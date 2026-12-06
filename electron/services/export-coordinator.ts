import {
  BrowserWindow,
  dialog,
  MessageChannelMain,
  utilityProcess,
  type MessagePortMain,
  type UtilityProcess,
} from "electron";
import { stat } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { isArrayBuffer } from "node:util/types";
import type {
  ExportRequest,
  ExportStatus,
} from "../../shared/contracts/editor";
import { record } from "../../shared/validation/editor";
import { snapshotEffects } from "../../shared/validation/effects";
import { DocumentRegistry } from "./document-registry";
import { sendDocument } from "./document-stream";
import type { ExportController } from "../ipc/editor.handlers";
import { AtomicOutput } from "./atomic-output";
import { exportBudgets } from "../../src/engine/jobs/export-budget";
import { exportFailureCode, exportFailureMessage, exportRenderStage } from "../../shared/validation/export-error";

/** 主程序只調度、受控串流寫入與原子替換，不做像素迴圈或編碼。 */
export class ExportCoordinator implements ExportController {
  private job: {
    id: string;
    abort: AbortController;
    done: Promise<void>;
  } | null = null;
  private choosing = false;
  constructor(
    private readonly owner: BrowserWindow,
    private readonly documents: DocumentRegistry,
  ) {}
  get active(): boolean {
    return this.job !== null || this.choosing;
  }
  async start(request: ExportRequest): Promise<string | null> {
    if (this.active) throw new Error("BUSY");
    const document = this.documents.get(
      request.documentId,
      this.owner.webContents.id,
    );
    if (
      request.format === "jpeg" &&
      (request.mask.width > 65535 || request.mask.height > 65535)
    )
      throw new Error("JPEG_SIZE_LIMIT");
    this.choosing = true;
    let target: string | undefined;
    try {
      const result = await dialog.showSaveDialog(this.owner, {
        title: "匯出 8-bit sRGB 成品",
        defaultPath: "LumaBloom." + (request.format === "png" ? "png" : "jpg"),
        filters: [
          {
            name: request.format === "png" ? "PNG 無損" : "JPEG 有損",
            extensions: request.format === "png" ? ["png"] : ["jpg", "jpeg"],
          },
        ],
      });
      if (result.canceled || !result.filePath) return null;
      target = result.filePath;
      const extension = extname(target).toLowerCase();
      if (
        !(request.format === "png"
          ? extension === ".png"
          : [".jpg", ".jpeg"].includes(extension))
      )
        throw new Error("INVALID_EXTENSION");
      const destination = await stat(target).catch(() => null),
        source = await document.handle.stat();
      if (
        resolve(target) === resolve(document.path) ||
        (destination &&
          destination.dev === source.dev &&
          destination.ino === source.ino)
      )
        throw new Error("SOURCE_OVERWRITE_DENIED");
    } finally {
      this.choosing = false;
    }
    const id = randomUUID(),
      abort = new AbortController();
    const snapshot = {
      ...structuredClone(request),
      parameters: snapshotEffects(request.parameters),
    };
    const job = { id, abort, done: Promise.resolve() };
    this.job = job;
    job.done = this.run(id, target, snapshot, abort.signal).finally(() => {
      if (this.job === job) this.job = null;
    });
    return id;
  }
  async cancel(id: string): Promise<void> {
    if (!this.job || this.job.id !== id) throw new Error("UNKNOWN_JOB");
    this.job.abort.abort();
    await this.job.done;
  }
  async dispose(): Promise<void> {
    if (this.job) {
      this.job.abort.abort();
      await this.job.done;
    }
  }
  private status(status: ExportStatus): void {
    if (!this.owner.isDestroyed())
      this.owner.webContents.send("export:status", status);
  }
  private async run(
    id: string,
    target: string,
    request: ExportRequest,
    signal: AbortSignal,
  ): Promise<void> {
    const outputFile = new AtomicOutput(target, id);
    let renderer: BrowserWindow | undefined,
      encoder: UtilityProcess | undefined;
    let encoderExit: Promise<void> | undefined;
    const ports: MessagePortMain[] = [];
    let finalState: ExportStatus["state"] = "failed",
      finalMessage = "匯出失敗，既有成品未被替換。";
    let rejectJob: ((error: Error) => void) | undefined;
    let stage = "準備輸出";
    const cancel = (): void => {
      rejectJob?.(new Error("CANCELLED"));
      for (const port of ports) port.close();
      renderer?.destroy();
      encoder?.kill();
    };
    try {
      this.status({
        id,
        state: "running",
        progress: 0,
        message: "準備完整解析度匯出…",
      });
      const document = this.documents.get(
        request.documentId,
        this.owner.webContents.id,
      );
      const budgets = exportBudgets(request.mask.width, request.mask.height, document.encodedBytes, document.resourceBudgetBytes, request.format);
      if (signal.aborted) throw new Error("CANCELLED");
      await outputFile.open();
      stage = "建立匯出程序";
      renderer = new BrowserWindow({
        show: false,
        webPreferences: {
          preload: join(__dirname, "export-preload.cjs"),
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          webSecurity: true,
          backgroundThrottling: false,
          webviewTag: false,
        },
      });
      renderer.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      renderer.webContents.on("will-navigate", (event) =>
        event.preventDefault(),
      );
      renderer.webContents.on("will-redirect", (event) =>
        event.preventDefault(),
      );
      const source = new MessageChannelMain(),
        rows = new MessageChannelMain(),
        output = new MessageChannelMain(),
        control = new MessageChannelMain();
      ports.push(source.port2, output.port1, control.port2);
      encoder = utilityProcess.fork(join(__dirname, "encoder.cjs"), [], {
        serviceName: "LumaBloom Encoder",
        stdio: "ignore",
      });
      encoderExit = new Promise<void>((resolve) =>
        encoder!.once("exit", () => resolve()),
      );
      const completion = new Promise<void>((resolve, reject) => {
        rejectJob = reject;
        let writing = false,
          sequence = 0;
        output.port1.on("message", (event: Electron.MessageEvent) => {
          const data: unknown = event.data;
          if (!record(data))
            return reject(new Error("INVALID_ENCODER_MESSAGE"));
          if (data["type"] === "error") {
            stage = "編碼";
            const code = exportFailureCode(data["code"]);
            return reject(new Error(code === "UNKNOWN" ? "ENCODE_FAILED" : code));
          }
          if (data["type"] === "done" && !writing) {
            resolve();
            return;
          }
          if (
            data["type"] !== "chunk" ||
            writing ||
            data["sequence"] !== sequence ||
            !isArrayBuffer(data["buffer"]) ||
            data["buffer"].byteLength > 1024 * 1024
          )
            return reject(new Error("INVALID_ENCODER_MESSAGE"));
          writing = true;
          const bytes = new Uint8Array(data["buffer"]);
          void (async () => {
            await outputFile.write(bytes, signal);
            writing = false;
            output.port1.postMessage({ ack: sequence++ });
          })().catch((error: unknown) => { stage = "寫入成品"; reject(error); });
        });
        control.port2.on("message", (event: Electron.MessageEvent) => {
          const data: unknown = event.data;
          if (record(data) && data["type"] === "error") {
            stage = exportRenderStage(data["stage"]);
            if (data["code"] === "RESOURCE_BUDGET_EXCEEDED" && Number.isSafeInteger(data["budget"]) && Number(data["budget"]) > 0 && Number.isSafeInteger(data["renderBytes"]) && Number(data["renderBytes"]) >= 0) {
              stage += `，${request.mask.width}×${request.mask.height}，總預算 ${Math.floor(Number(data["budget"]) / 1048576)} MiB／渲染 ${Math.floor(Number(data["renderBytes"]) / 1048576)} MiB`;
            }
            const code = exportFailureCode(data["code"]);
            reject(new Error(code === "UNKNOWN" ? "RENDER_FAILED" : code));
            return;
          }
          if (
            record(data) &&
            data["type"] === "progress" &&
            Number.isSafeInteger(data["rows"]) &&
            Number(data["rows"]) >= 0 &&
            Number(data["rows"]) <= request.mask.height
          )
            this.status({
              id,
              state: "running",
              progress:
                0.1 + (Number(data["rows"]) / request.mask.height) * 0.8,
              message: "合成與編碼中…",
            });
          else reject(new Error("RENDER_FAILED"));
        });
        renderer!.webContents.once("render-process-gone", () =>
          reject(new Error("RENDERER_EXITED")),
        );
        encoder!.once("exit", () => reject(new Error("ENCODER_EXITED")));
        output.port1.start();
        control.port2.start();
      });
      // 先附上 rejection handler，避免載入期間程序中斷產生未處理的 Promise。
      void completion.catch(() => {});
      signal.addEventListener("abort", cancel, { once: true });
      stage = "載入匯出元件";
      await renderer.loadURL("app://lumabloom/export/index.html");
      if (signal.aborted) throw new Error("CANCELLED");
      encoder.postMessage(
        {
          width: request.mask.width,
          height: request.mask.height,
          format: request.format,
          quality: request.quality,
          budget: budgets.encoderBytes,
        },
        [rows.port2, output.port2],
      );
      renderer.webContents.postMessage(
        "export:job",
        {
          request,
          encodedBytes: document.encodedBytes,
          budget: document.resourceBudgetBytes,
        },
        [source.port1, rows.port1, control.port1],
      );
      const timeout = setTimeout(
        () => rejectJob?.(new Error("EXPORT_TIMEOUT")),
        30 * 60_000,
      );
      try {
        stage = "來源傳輸或影像處理";
        await Promise.all([
          completion,
          sendDocument(source.port2, document, signal),
        ]);
      } finally {
        clearTimeout(timeout);
      }
      if (signal.aborted) throw new Error("CANCELLED");
      stage = "完成成品寫入";
      await outputFile.commit(signal);
      finalState = "completed";
      finalMessage = "已匯出完整解析度 8-bit sRGB 成品。";
    } catch (error: unknown) {
      finalMessage = exportFailureMessage(error, stage);
      if (signal.aborted) {
        finalState = "cancelled";
        finalMessage = "匯出已取消，暫存與工作資源已清理。";
      }
    } finally {
      signal.removeEventListener("abort", cancel);
      for (const port of ports) port.close();
      if (renderer && !renderer.isDestroyed()) renderer.destroy();
      encoder?.kill();
      if (encoderExit) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const stopped = await Promise.race([
          encoderExit.then(() => true),
          new Promise<boolean>((resolve) => {
            timer = setTimeout(() => resolve(false), 5000);
          }),
        ]);
        clearTimeout(timer);
        if (!stopped) {
          finalState = "failed";
          finalMessage = "工作已停止，但編碼程序尚未完成清理。";
        }
      }
      try {
        await outputFile.dispose();
      } catch {
        finalState = "failed";
        finalMessage = "工作已停止，但暫存清理失敗；請檢查儲存位置權限。";
      }
      this.status({
        id,
        state: finalState,
        progress: finalState === "completed" ? 1 : 0,
        message: finalMessage,
      });
    }
  }
}
