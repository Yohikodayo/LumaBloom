const crcTable = new Uint32Array(256).map((_, n) => {
  let value = n;
  for (let i = 0; i < 8; i++)
    value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

/** PNG 結構 CRC-32，僅供引擎／編碼環境使用，不在 Electron 主程序掃描全圖。 */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** 建立單一 PNG chunk，保留明確長度與完整性校驗。 */
export function pngChunk(
  type: "IHDR" | "sRGB" | "IDAT" | "IEND",
  data: Uint8Array = new Uint8Array(),
): Uint8Array<ArrayBuffer> {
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
