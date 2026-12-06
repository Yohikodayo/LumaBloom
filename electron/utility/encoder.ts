import type { MessagePortMain, MessageEvent } from "electron";
import { isArrayBuffer } from "node:util/types";
import { encodePng } from "../../src/engine/encoding/png-encoder";
import { encodeJpeg } from "../../src/engine/encoding/jpeg-encoder";
import { record } from "../../shared/validation/editor";
import { exportFailureCode } from "../../shared/validation/export-error";

/** utility 只接收像素與受控工作通道，不接收路徑，也不 import 檔案或 shell API。 */
process.parentPort?.once("message", (event: MessageEvent) => {
  const job: unknown = event.data;
  if (
    !record(job) ||
    !Number.isSafeInteger(job["width"]) ||
    !Number.isSafeInteger(job["height"]) ||
    Number(job["width"]) < 1 ||
    Number(job["height"]) < 1 ||
    !["png", "jpeg"].includes(String(job["format"])) ||
    ![100, 75, 50].includes(Number(job["quality"])) ||
    !Number.isSafeInteger(job["budget"]) ||
    event.ports.length !== 2
  )
    return;
  const [rowsPort, outputPort] = event.ports as [
    MessagePortMain,
    MessagePortMain,
  ];
  const abort = new AbortController();
  rowsPort.on("close", () => abort.abort());
  outputPort.on("close", () => abort.abort());
  rowsPort.start();
  outputPort.start();
  const next = (port: MessagePortMain): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => finish(new Error("ENCODER_TIMEOUT")),
        60_000,
      );
      const cancel = (): void => finish(new Error("CANCELLED"));
      const message = (event: MessageEvent): void =>
        finish(undefined, event.data as unknown);
      const finish = (error?: Error, data?: unknown): void => {
        clearTimeout(timer);
        port.removeListener("message", message);
        abort.signal.removeEventListener("abort", cancel);
        if (error) reject(error);
        else resolve(data);
      };
      port.once("message", message);
      abort.signal.addEventListener("abort", cancel, { once: true });
    });
  const rows = async function* (): AsyncGenerator<Uint8Array<ArrayBuffer>> {
    for (let sequence = 0; sequence < Number(job["height"]); sequence++) {
      const pending = next(rowsPort);
      if (sequence === 0) rowsPort.postMessage({ ready: true });
      const message = await pending;
      if (
        !record(message) ||
        message["type"] !== "row" ||
        message["sequence"] !== sequence ||
        // Electron 傳入的 buffer 可能來自另一個 V8 context；instanceof 會誤拒絕合法資料。
        !isArrayBuffer(message["buffer"]) ||
        message["buffer"].byteLength !== Number(job["width"]) * 4
      )
        throw new Error("INVALID_ROW");
      yield new Uint8Array(message["buffer"]);
      rowsPort.postMessage({ ack: sequence });
    }
    const ending = await next(rowsPort);
    if (!record(ending) || ending["type"] !== "end")
      throw new Error("INVALID_ROW");
  };
  void (async () => {
    const stream =
      job["format"] === "png"
        ? encodePng(
            Number(job["width"]),
            Number(job["height"]),
            rows(),
            Number(job["budget"]),
            abort.signal,
          )
        : encodeJpeg(
            Number(job["width"]),
            Number(job["height"]),
            rows(),
            job["quality"] as 100 | 75 | 50,
            Number(job["budget"]),
            abort.signal,
          );
    let sequence = 0;
    for await (const chunk of stream) {
      const pending = next(outputPort);
      outputPort.postMessage({ type: "chunk", sequence, buffer: chunk.buffer });
      const ack = await pending;
      if (!record(ack) || ack["ack"] !== sequence++)
        throw new Error("INVALID_ACK");
    }
    outputPort.postMessage({ type: "done" });
  })().catch((error: unknown) => outputPort.postMessage({ type: "error", code: exportFailureCode(error) }));
});
