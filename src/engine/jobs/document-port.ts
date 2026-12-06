import { record } from "../../../shared/validation/editor";
import { EngineError } from "../errors";

/** 接收主程序授權文件的有界區塊，逐塊 ack；不接受 URL、檔案路徑或其他指令。 */
export function receiveDocument(
  port: MessagePort,
  encodedBytes: number,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const parts: ArrayBuffer[] = [];
    let size = 0,
      sequence = 0;
    const timer = setTimeout(
      () => finish(new EngineError("INVALID_IMAGE")),
      60_000,
    );
    const abort = (): void => finish(new EngineError("CANCELLED"));
    const finish = (error?: Error, bytes?: Uint8Array<ArrayBuffer>): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      port.onmessage = null;
      port.close();
      if (error) reject(error);
      else resolve(bytes!);
    };
    port.onmessage = (event: MessageEvent<unknown>) => {
      const message = event.data;
      if (!record(message)) return finish(new EngineError("INVALID_IMAGE"));
      if (
        message["type"] === "chunk" &&
        message["sequence"] === sequence &&
        message["buffer"] instanceof ArrayBuffer &&
        message["buffer"].byteLength > 0 &&
        message["buffer"].byteLength <= 1024 * 1024 &&
        size + message["buffer"].byteLength <= encodedBytes
      ) {
        parts.push(message["buffer"]);
        size += message["buffer"].byteLength;
        port.postMessage({ ack: sequence++ });
      } else if (message["type"] === "end" && size === encodedBytes) {
        void new Blob(parts).arrayBuffer().then(
          (buffer) => finish(undefined, new Uint8Array(buffer)),
          () => finish(new EngineError("RESOURCE_BUDGET_EXCEEDED")),
        );
      } else finish(new EngineError("INVALID_IMAGE"));
    };
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    else port.start();
  });
}
