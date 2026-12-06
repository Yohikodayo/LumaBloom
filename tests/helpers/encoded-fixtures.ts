import { deflateSync } from "node:zlib";
import { crc32 } from "../../src/engine/formats/png";

/** 僅供 Node 測試合成 PNG，不為產品選定編碼器。 */
export function pngChunk(
  type: string,
  data: Uint8Array = new Uint8Array(),
): Uint8Array {
  const bytes = new Uint8Array(data.length + 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  [...type].forEach((character, i) => {
    bytes[i + 4] = character.charCodeAt(0);
  });
  bytes.set(data, 8);
  view.setUint32(bytes.length - 4, crc32(bytes.subarray(4, bytes.length - 4)));
  return bytes;
}

export function pngFixture(
  chunks: Uint8Array[] = [],
  width = 2,
  height = 2,
): Uint8Array<ArrayBuffer> {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8;
  header[9] = 6;
  const raw = new Uint8Array((width * 4 + 1) * height);
  for (let y = 0; y < height; y++)
    raw.fill(255, y * (width * 4 + 1) + 1, (y + 1) * (width * 4 + 1));
  return join([
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", header),
    ...chunks,
    pngChunk("IDAT", deflateSync(raw)),
    pngChunk("IEND"),
  ]);
}

/** TIFF 單一 SHORT 標記，供 EXIF 方向／色彩檢查測試使用。 */
export function tiffFixture(tag: number, value: number): Uint8Array {
  const bytes = new Uint8Array(26);
  const view = new DataView(bytes.buffer);
  bytes.set([0x49, 0x49]);
  view.setUint16(2, 42, true);
  view.setUint32(4, 8, true);
  view.setUint16(8, 1, true);
  view.setUint16(10, tag, true);
  view.setUint16(12, 3, true);
  view.setUint32(14, 1, true);
  view.setUint16(18, value, true);
  return bytes;
}

export function jpegSegment(marker: number, payload: Uint8Array): Uint8Array {
  return join([
    new Uint8Array([
      255,
      marker,
      (payload.length + 2) >> 8,
      (payload.length + 2) & 255,
    ]),
    payload,
  ]);
}

/** 只含中繼資料的 JPEG 結構，不宣稱為可解碼的完整 JPEG。 */
export function jpegMetadataFixture(segments: Uint8Array[] = []): Uint8Array {
  return join([
    new Uint8Array([255, 216]),
    ...segments,
    jpegSegment(
      0xc0,
      new Uint8Array([8, 0, 2, 0, 3, 3, 1, 17, 0, 2, 17, 0, 3, 17, 0]),
    ),
    jpegSegment(0xda, new Uint8Array([3, 1, 0, 2, 0, 3, 0, 0, 63, 0])),
    new Uint8Array([255, 217]),
  ]);
}

export function join(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(
    parts.reduce((sum, part) => sum + part.length, 0),
  );
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
}

export { iccProfileFixture } from "./icc-fixture";
