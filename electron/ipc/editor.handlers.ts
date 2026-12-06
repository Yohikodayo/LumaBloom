import {
  app,
  dialog,
  ipcMain,
  type BrowserWindow,
  type IpcMainInvokeEvent,
} from "electron";
import { join } from "node:path";
import {
  EDITOR_CHANNELS,
  type ExportRequest,
} from "../../shared/contracts/editor";
import type { DesktopResult } from "../../shared/contracts/desktop-api";
import {
  isExportRequest,
  isId,
  isName,
  record,
} from "../../shared/validation/editor";
import { isEffectParameters } from "../../shared/validation/effects";
import { isTrustedPage } from "../security/policies";
import { DocumentRegistry } from "../services/document-registry";
import { transferDocument } from "../services/document-stream";
import { PresetService } from "../services/preset.service";

/** 匯出協調器只接受已驗證的快照，並保持工作擁有者綁定。 */
export interface ExportController {
  start(request: ExportRequest): Promise<string | null>;
  cancel(id: string): Promise<void>;
  dispose(): Promise<void>;
  readonly active: boolean;
}

export function registerEditorHandlers(
  window: BrowserWindow,
  development: boolean,
  registry: DocumentRegistry,
  exports: ExportController,
): () => void {
  const presets = new PresetService(join(app.getPath("userData"), "presets"));
  const ownerId = window.webContents.id;
  const channels: string[] = [],
    streams = new Map<string, () => void>();
  let dirty = false,
    allowedClose = false,
    prompting = false,
    opening = false;
  const confirmLeave = async (): Promise<boolean> => {
    if (!dirty) return true;
    const response = await dialog.showMessageBox(window, {
      type: "warning",
      message: "目前編輯尚未匯出。",
      detail: "成品匯出不會保存可繼續編輯的歷史與遮色片。",
      buttons: ["返回編輯", "先匯出", "捨棄變更"],
      defaultId: 0,
      cancelId: 0,
    });
    if (response.response === 1)
      window.webContents.send("editor:request-export");
    return response.response === 2;
  };
  const handle = (
    channel: string,
    action: (...args: unknown[]) => Promise<unknown>,
  ): void => {
    channels.push(channel);
    ipcMain.handle(
      channel,
      async (
        event: IpcMainInvokeEvent,
        ...args: unknown[]
      ): Promise<DesktopResult<unknown>> => {
        if (
          window.isDestroyed() ||
          event.sender !== window.webContents ||
          event.senderFrame !== window.webContents.mainFrame ||
          !event.senderFrame ||
          !isTrustedPage(event.senderFrame.url, development)
        )
          return {
            ok: false,
            error: {
              code: "UNAUTHORIZED_SENDER",
              message: "此視窗無權執行桌面操作。",
            },
          };
        try {
          return { ok: true, value: await action(...args) };
        } catch (error) {
          const code = error instanceof Error ? error.message : "";
          if (
            ["INVALID_REQUEST", "UNKNOWN_DOCUMENT", "UNKNOWN_JOB"].includes(
              code,
            )
          )
            return {
              ok: false,
              error: {
                code: "INVALID_REQUEST",
                message: "請求格式、文件或工作 ID 無效。",
              },
            };
          if (code === "BUSY")
            return {
              ok: false,
              error: { code: "BUSY", message: "請先完成或取消目前工作。" },
            };
          if (code === "RESOURCE_BUDGET_EXCEEDED")
            return {
              ok: false,
              error: {
                code: "RESOURCE_BUDGET_EXCEEDED",
                message: "目前可用記憶體不足，無法完成此影像工作。",
              },
            };
          const message =
            code === "SOURCE_OVERWRITE_DENIED"
              ? "請選擇不同的成品位置，不能覆寫原圖。"
              : code === "JPEG_SIZE_LIMIT"
                ? "JPEG 格式單邊最多 65535 px，請選擇 PNG 輸出。"
                : code === "INVALID_EXTENSION"
                  ? "副檔名與匯出格式不一致，請重新選擇目的地。"
                  : "桌面操作失敗，請確認檔案格式、來源是否變更或預設是否損壞。";
          return { ok: false, error: { code: "FILE_ERROR", message } };
        }
      },
    );
  };
  handle(EDITOR_CHANNELS.open, async (...args) => {
    if (args.length) throw new Error("INVALID_REQUEST");
    if (exports.active || opening) throw new Error("BUSY");
    opening = true;
    try {
      if (!(await confirmLeave())) return null;
      const result = await dialog.showOpenDialog(window, {
        properties: ["openFile"],
        filters: [{ name: "影像", extensions: ["jpg", "jpeg", "png"] }],
      });
      if (result.canceled || !result.filePaths[0]) return null;
      const document = await registry.add(
        result.filePaths[0],
        window.webContents.id,
      );
      return {
        id: document.id,
        encodedBytes: document.encodedBytes,
        resourceBudgetBytes: document.resourceBudgetBytes,
      };
    } finally {
      opening = false;
    }
  });
  handle(EDITOR_CHANNELS.read, async (...args) => {
    if (args.length !== 1 || !isId(args[0])) throw new Error("INVALID_REQUEST");
    const document = registry.get(args[0], window.webContents.id);
    streams.get(document.id)?.();
    streams.set(document.id, transferDocument(window.webContents, document));
    return null;
  });
  handle(EDITOR_CHANNELS.close, async (...args) => {
    if (args.length !== 1 || !isId(args[0]) || exports.active)
      throw new Error("INVALID_REQUEST");
    streams.get(args[0])?.();
    streams.delete(args[0]);
    await registry.close(args[0], window.webContents.id);
    return null;
  });
  handle(EDITOR_CHANNELS.dirty, async (...args) => {
    if (args.length !== 1 || typeof args[0] !== "boolean")
      throw new Error("INVALID_REQUEST");
    dirty = args[0];
    return null;
  });
  handle(EDITOR_CHANNELS.listPresets, async (...args) => {
    if (args.length) throw new Error("INVALID_REQUEST");
    return presets.list();
  });
  handle(EDITOR_CHANNELS.savePreset, async (...args) => {
    const value = args[0];
    if (
      args.length !== 1 ||
      !record(value) ||
      Object.keys(value).length !== 2 ||
      !isName(value["name"]) ||
      !isEffectParameters(value["parameters"])
    )
      throw new Error("INVALID_REQUEST");
    await presets.save(value["name"], value["parameters"]);
    return null;
  });
  handle(EDITOR_CHANNELS.deletePreset, async (...args) => {
    if (args.length !== 1 || !isId(args[0])) throw new Error("INVALID_REQUEST");
    const result = await dialog.showMessageBox(window, {
      type: "question",
      message: "刪除此使用者預設？",
      buttons: ["取消", "刪除"],
      defaultId: 0,
      cancelId: 0,
    });
    if (result.response === 1) await presets.delete(args[0]);
    return null;
  });
  handle(EDITOR_CHANNELS.export, async (...args) => {
    if (args.length !== 1 || !isExportRequest(args[0]))
      throw new Error("INVALID_REQUEST");
    return exports.start(args[0]);
  });
  handle(EDITOR_CHANNELS.cancel, async (...args) => {
    if (args.length !== 1 || !isId(args[0])) throw new Error("INVALID_REQUEST");
    await exports.cancel(args[0]);
    return null;
  });
  window.on("close", (event) => {
    if (allowedClose) return;
    event.preventDefault();
    if (prompting) return;
    prompting = true;
    void (async () => {
      if (exports.active) {
        await dialog.showMessageBox(window, {
          type: "info",
          message: "請先完成或取消匯出，再關閉視窗。",
        });
        return;
      }
      if (await confirmLeave()) {
        allowedClose = true;
        window.close();
      }
    })().finally(() => {
      prompting = false;
    });
  });
  return () => {
    for (const channel of channels) ipcMain.removeHandler(channel);
    for (const close of streams.values()) close();
    void exports.dispose();
    void registry.closeOwner(ownerId);
  };
}
