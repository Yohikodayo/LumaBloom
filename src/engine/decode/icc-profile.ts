import { EngineError } from "../errors";

/**
 * 驗證 Chromium 可處理的 RGB matrix/TRC ICC v2/v4 結構。
 * 不以描述檔名稱推定色域；真正轉換由瀏覽器解碼器及 sRGB Canvas 完成。
 */
export function validateRgbProfile(bytes: Uint8Array): void {
  const invalid = (): never => { throw new EngineError("INVALID_COLOR_PROFILE"); };
  if (bytes.length < 132) invalid();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (offset: number) => String.fromCharCode(...bytes.subarray(offset, offset + 4));
  if (view.getUint32(0) !== bytes.length || text(36) !== "acsp") invalid();
  if (![2, 4].includes(bytes[8]!) || text(16) !== "RGB " || text(20) !== "XYZ " ||
      !["mntr", "scnr", "spac", "prtr"].includes(text(12)))
    throw new EngineError("UNSUPPORTED_COLOR");
  const count = view.getUint32(128), tableEnd = 132 + count * 12;
  if (!count || tableEnd > bytes.length) invalid();
  const tags = new Map<string, { offset: number; size: number }>();
  for (let i = 0; i < count; i++) {
    const position = 132 + i * 12;
    const name = text(position), offset = view.getUint32(position + 4), size = view.getUint32(position + 8);
    if (tags.has(name) || offset < tableEnd || offset % 4 || size < 8 || offset + size > bytes.length) invalid();
    tags.set(name, { offset, size });
  }
  const matrix: number[][] = [];
  for (const name of ["rXYZ", "gXYZ", "bXYZ", "wtpt"]) {
    const tag = tags.get(name);
    if (!tag) throw new EngineError("UNSUPPORTED_COLOR");
    if (tag.size < 20 || text(tag.offset) !== "XYZ ") invalid();
    const xyz = [8, 12, 16].map(delta => view.getInt32(tag.offset + delta) / 65536);
    if (name !== "wtpt") matrix.push(xyz);
  }
  const [r, g, b] = matrix as [number[], number[], number[]];
  const determinant = r[0]! * (g[1]! * b[2]! - g[2]! * b[1]!) - g[0]! * (r[1]! * b[2]! - r[2]! * b[1]!) + b[0]! * (r[1]! * g[2]! - r[2]! * g[1]!);
  if (Math.abs(determinant) < 1e-8) invalid();
  for (const name of ["rTRC", "gTRC", "bTRC"]) {
    const tag = tags.get(name);
    if (!tag) throw new EngineError("UNSUPPORTED_COLOR");
    if (tag.size < 12) invalid();
    const kind = text(tag.offset);
    if (kind === "curv") {
      const entries = view.getUint32(tag.offset + 8);
      if (12 + entries * 2 > tag.size) invalid();
      if (entries === 1 && view.getUint16(tag.offset + 12) === 0) invalid();
      for (let i = 1; i < entries; i++)
        if (view.getUint16(tag.offset + 12 + i * 2) < view.getUint16(tag.offset + 10 + i * 2)) invalid();
    } else if (kind === "para") {
      const fn = view.getUint16(tag.offset + 8), parameters = [1, 3, 4, 5, 7][fn];
      if (!parameters || 12 + parameters * 4 > tag.size || view.getInt32(tag.offset + 12) <= 0) invalid();
      if (fn > 0 && view.getInt32(tag.offset + 16) <= 0) invalid();
    } else throw new EngineError("UNSUPPORTED_COLOR");
  }
}

/** 以工作記憶體預算限制 iCCP 解壓，不將描述檔解壓大小誤作照片解析度配額。 */
export async function inflateProfile(bytes: Uint8Array<ArrayBuffer>, budget: number, signal?: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
  const parts: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      if (signal?.aborted) throw new EngineError("CANCELLED");
      const part = await reader.read();
      if (part.done) break;
      length += part.value.byteLength;
      if (length * 3 > budget) throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
      parts.push(part.value);
    }
    const result = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) { result.set(part, offset); offset += part.length; }
    return result;
  } catch (error) {
    if (error instanceof EngineError) throw error;
    throw new EngineError("INVALID_COLOR_PROFILE");
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
