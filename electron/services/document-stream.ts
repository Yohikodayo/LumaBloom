import {
  MessageChannelMain,
  type WebContents,
  type MessagePortMain,
} from "electron";
import type { RegisteredDocument } from "./document-registry";

/** 每次僅容許一塊 1 MiB 資料在途；ack 必須與序號相符，逾時／關閉即釋放通道。 */
export async function sendDocument(
  port: MessagePortMain,
  document: RegisteredDocument,
  signal?: AbortSignal,
): Promise<void> {
  let closed = false;
  const close = (): void => {
    closed = true;
  };
  port.on("close", close);
  port.start();
  const unchanged = async (): Promise<void> => {
    const stat = await document.handle.stat();
    if (
      stat.size !== document.encodedBytes ||
      stat.mtimeMs !== document.modified
    )
      throw new Error("SOURCE_CHANGED");
  };
  try {
    await unchanged();
    const buffer = Buffer.alloc(1024 * 1024);
    for (
      let offset = 0, sequence = 0;
      offset < document.encodedBytes;
      sequence++
    ) {
      if (closed || signal?.aborted) throw new Error("CANCELLED");
      const { bytesRead } = await document.handle.read(
        buffer,
        0,
        Math.min(buffer.length, document.encodedBytes - offset),
        offset,
      );
      if (!bytesRead) throw new Error("SOURCE_CHANGED");
      const bytes = new Uint8Array(bytesRead);
      bytes.set(buffer.subarray(0, bytesRead));
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => done(new Error("STREAM_TIMEOUT")),
          30_000,
        );
        const listener = (event: Electron.MessageEvent): void => {
          const value: unknown = event.data;
          if (
            typeof value === "object" &&
            value !== null &&
            "ack" in value &&
            value.ack === sequence
          )
            done();
          else done(new Error("INVALID_STREAM_MESSAGE"));
        };
        const cancelled = (): void => done(new Error("CANCELLED"));
        const done = (error?: Error): void => {
          clearTimeout(timer);
          port.removeListener("message", listener);
          port.removeListener("close", cancelled);
          signal?.removeEventListener("abort", cancelled);
          if (error) reject(error);
          else resolve();
        };
        port.on("message", listener);
        port.once("close", cancelled);
        signal?.addEventListener("abort", cancelled, { once: true });
        port.postMessage({ type: "chunk", sequence, buffer: bytes.buffer });
      });
      offset += bytesRead;
    }
    await unchanged();
    port.postMessage({ type: "end" });
  } finally {
    port.removeListener("close", close);
  }
}

/** 通道綁定已驗證的文件與視窗，renderer 不取得任意檔案位址。 */
export function transferDocument(
  contents: WebContents,
  document: RegisteredDocument,
): () => void {
  const { port1, port2 } = new MessageChannelMain();
  contents.postMessage("document:port", { id: document.id }, [port1]);
  void sendDocument(port2, document)
    .catch(() => {
      port2.postMessage({
        type: "error",
        message: "讀取來源失敗，檔案可能已變更。",
      });
    })
    .finally(() => port2.close());
  return () => port2.close();
}
