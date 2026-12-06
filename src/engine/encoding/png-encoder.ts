import { EngineError } from "../errors";
import { pngChunk } from "../formats/png";
import { checkedPixelCount } from "../tiles/tile-planner";

/** 編碼器暫時資源的保守預算，不配置完整 RGBA 輸出或完整 PNG 緩衝。 */
export function pngWorkingBytes(width: number): number {
  if (!Number.isSafeInteger(width) || width < 1 || width > 0x7fffffff)
    throw new EngineError("INVALID_IMAGE");
  return 2 * 1024 * 1024 + width * 12;
}

/**
 * 串流編碼 8-bit 非預乘 sRGB RGBA。逐列、無損 DEFLATE，固定 filter 0，不攜帶來源 ICC／EXIF。
 * 使用標準 CompressionStream，不依賴原生 Node 擴充；只能在編碼 utility／測試環境呼叫。
 * 消費端 await 每個區塊完成寫入以施加背壓，取消或中途停止會關閉壓縮串流。
 */
export async function* encodePng(
  width: number,
  height: number,
  rows: AsyncIterable<Uint8Array<ArrayBuffer>>,
  availableBytes: number,
  signal?: AbortSignal,
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  checkedPixelCount(width, height);
  if (width > 0x7fffffff || height > 0x7fffffff)
    throw new EngineError("INVALID_IMAGE");
  if (
    !Number.isSafeInteger(availableBytes) ||
    availableBytes < pngWorkingBytes(width)
  )
    throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
  if (signal?.aborted) throw new EngineError("CANCELLED");
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8;
  header[9] = 6;
  yield new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  yield pngChunk("IHDR", header);
  yield pngChunk("sRGB", new Uint8Array([0]));
  let compression: CompressionStream;
  try {
    compression = new CompressionStream("deflate");
  } catch {
    throw new EngineError("ENCODE_FAILED");
  }
  const writer = compression.writable.getWriter();
  const reader = compression.readable.getReader();
  let producerError: unknown;
  const abort = (): void => {
    const error = new EngineError("CANCELLED");
    void writer.abort(error).catch(() => {});
    void reader.cancel(error).catch(() => {});
  };
  signal?.addEventListener("abort", abort, { once: true });
  const finished = (async () => {
    let count = 0;
    for await (const row of rows) {
      if (signal?.aborted) throw new EngineError("CANCELLED");
      if (
        !(row instanceof Uint8Array) ||
        row.length !== width * 4 ||
        count >= height
      )
        throw new EngineError("INVALID_IMAGE");
      const filtered = new Uint8Array(row.length + 1);
      filtered.set(row, 1);
      await writer.write(filtered);
      count++;
    }
    if (count !== height) throw new EngineError("INVALID_IMAGE");
    await writer.close();
  })().catch(async (error: unknown) => {
    producerError = error;
    await writer.abort(error).catch(() => {});
  });
  try {
    while (true) {
      if (signal?.aborted) throw new EngineError("CANCELLED");
      const part = await reader.read();
      if (part.done) break;
      yield pngChunk("IDAT", part.value);
    }
    await finished;
    if (signal?.aborted) throw new EngineError("CANCELLED");
    if (producerError) throw producerError;
    yield pngChunk("IEND");
  } catch (error) {
    if (signal?.aborted) throw new EngineError("CANCELLED");
    // 影像列通道的錯誤保留給 utility 白名單處理，不將傳輸失敗偽裝成壓縮錯誤。
    if (producerError) throw producerError;
    if (error instanceof EngineError) throw error;
    throw new EngineError("ENCODE_FAILED");
  } finally {
    signal?.removeEventListener("abort", abort);
    await reader.cancel().catch(() => {});
    await writer.abort().catch(() => {});
    await finished;
    reader.releaseLock();
    writer.releaseLock();
  }
}
