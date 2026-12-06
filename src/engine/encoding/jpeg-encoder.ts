import { EngineError } from "../errors";
import { checkedPixelCount } from "../tiles/tile-planner";

const LUMA = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16,
  24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109,
  103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101,
  72, 92, 95, 98, 112, 100, 103, 99,
];
const CHROMA = [
  17,
  18,
  24,
  47,
  99,
  99,
  99,
  99,
  18,
  21,
  26,
  66,
  99,
  99,
  99,
  99,
  24,
  26,
  56,
  99,
  99,
  99,
  99,
  99,
  47,
  66,
  99,
  99,
  99,
  99,
  99,
  99,
  ...Array<number>(32).fill(99),
];
const ZIGZAG: number[] = [];
for (let diagonal = 0; diagonal <= 14; diagonal++) {
  const rows = Array.from(
    { length: Math.min(7, diagonal) - Math.max(0, diagonal - 7) + 1 },
    (_, i) => i + Math.max(0, diagonal - 7),
  );
  if (diagonal % 2 === 0) rows.reverse();
  for (const row of rows) ZIGZAG.push(row * 8 + diagonal - row);
}
const COS = Array.from({ length: 8 }, (_, k) =>
  Array.from(
    { length: 8 },
    (_, n) =>
      0.5 *
      (k === 0 ? Math.SQRT1_2 : 1) *
      Math.cos(((2 * n + 1) * k * Math.PI) / 16),
  ),
);
// 自訂、合法的固定長度 Huffman 表，不複製第三方編碼器實作。
const AC_VALUES = [0, 0xf0];
for (let run = 0; run < 16; run++)
  for (let size = 1; size <= 10; size++) AC_VALUES.push(run * 16 + size);
const AC_CODES = new Map(AC_VALUES.map((symbol, code) => [symbol, code]));

/** JPEG 4:4:4 baseline 的串流暫時預算，包含八列來源與熵編碼緩衝。 */
export function jpegWorkingBytes(width: number): number {
  if (!Number.isInteger(width) || width < 1 || width > 65535)
    throw new EngineError("INVALID_IMAGE");
  return width * 4 * 16 + 2 * 1024 * 1024;
}

class BitWriter {
  private current = new Uint8Array(65536);
  private offset = 0;
  private pending: Uint8Array<ArrayBuffer>[] = [];
  private value = 0;
  private count = 0;
  byte(value: number): void {
    this.current[this.offset++] = value;
    if (this.offset === this.current.length) {
      this.pending.push(this.current);
      this.current = new Uint8Array(65536);
      this.offset = 0;
    }
  }
  bits(value: number, count: number): void {
    this.value = (this.value << count) | value;
    this.count += count;
    while (this.count >= 8) {
      this.count -= 8;
      const byte = (this.value >>> this.count) & 255;
      this.byte(byte);
      if (byte === 255) this.byte(0);
    }
  }
  finish(): void {
    if (this.count) this.bits((1 << (8 - this.count)) - 1, 8 - this.count);
  }
  take(flush = false): Uint8Array<ArrayBuffer>[] {
    if (flush && this.offset) {
      this.pending.push(this.current.slice(0, this.offset));
      this.offset = 0;
    }
    const result = this.pending;
    this.pending = [];
    return result;
  }
}

function segment(marker: number, data: number[]): Uint8Array<ArrayBuffer> {
  const length = data.length + 2;
  return new Uint8Array([255, marker, length >> 8, length & 255, ...data]);
}

function transform(samples: Float64Array, table: number[]): Int32Array {
  const temporary = new Float64Array(64),
    coefficients = new Int32Array(64);
  for (let y = 0; y < 8; y++)
    for (let u = 0; u < 8; u++) {
      let sum = 0;
      for (let x = 0; x < 8; x++) sum += samples[y * 8 + x]! * COS[u]![x]!;
      temporary[y * 8 + u] = sum;
    }
  for (let v = 0; v < 8; v++)
    for (let u = 0; u < 8; u++) {
      let sum = 0;
      for (let y = 0; y < 8; y++) sum += temporary[y * 8 + u]! * COS[v]![y]!;
      coefficients[v * 8 + u] = Math.round(sum / table[v * 8 + u]!);
    }
  return coefficients;
}

function magnitude(value: number): number {
  return value === 0 ? 0 : Math.floor(Math.log2(Math.abs(value))) + 1;
}
function amplitude(writer: BitWriter, value: number, size: number): void {
  if (size) writer.bits(value < 0 ? (1 << size) - 1 + value : value, size);
}
function block(
  writer: BitWriter,
  values: Int32Array,
  previous: number,
): number {
  const difference = values[0]! - previous;
  const size = magnitude(difference);
  if (size > 11) throw new EngineError("ENCODE_FAILED");
  writer.bits(size, 4);
  amplitude(writer, difference, size);
  let zeros = 0;
  for (let position = 1; position < 64; position++) {
    const value = values[ZIGZAG[position]!]!;
    if (value === 0) {
      zeros++;
      continue;
    }
    while (zeros >= 16) {
      writer.bits(AC_CODES.get(0xf0)!, 8);
      zeros -= 16;
    }
    const size = magnitude(value);
    if (size > 10) throw new EngineError("ENCODE_FAILED");
    writer.bits(AC_CODES.get(zeros * 16 + size)!, 8);
    amplitude(writer, value, size);
    zeros = 0;
  }
  if (zeros) writer.bits(AC_CODES.get(0)!, 8);
  return values[0]!;
}

/**
 * 第一方純 TypeScript JPEG baseline 4:4:4 編碼器，逐八列輸出，不配置完整成品。
 * 品質 100／75／50 映射標準量化尺度 0／50／100（量化值下限 1），皆為有損。
 * 輸入須先在線性空間合成背景且 alpha=255；輸出 JFIF、8-bit sRGB 解讀，不保留 ICC／EXIF。
 */
export async function* encodeJpeg(
  width: number,
  height: number,
  rows: AsyncIterable<Uint8Array<ArrayBuffer>>,
  quality: 100 | 75 | 50,
  availableBytes: number,
  signal?: AbortSignal,
): AsyncGenerator<Uint8Array<ArrayBuffer>> {
  checkedPixelCount(width, height);
  if (width > 65535 || height > 65535 || ![100, 75, 50].includes(quality))
    throw new EngineError("INVALID_IMAGE");
  if (
    !Number.isSafeInteger(availableBytes) ||
    availableBytes < jpegWorkingBytes(width)
  )
    throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
  if (signal?.aborted) throw new EngineError("CANCELLED");
  const scale = 200 - quality * 2;
  const tables = [LUMA, CHROMA].map((table) =>
    table.map((v) =>
      Math.max(1, Math.min(255, Math.floor((v * scale + 50) / 100))),
    ),
  );
  yield new Uint8Array([255, 216]);
  yield segment(0xe0, [74, 70, 73, 70, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  yield segment(
    0xdb,
    tables.flatMap((table, id) => [id, ...ZIGZAG.map((i) => table[i]!)]),
  );
  yield segment(0xc0, [
    8,
    height >> 8,
    height & 255,
    width >> 8,
    width & 255,
    3,
    1,
    0x11,
    0,
    2,
    0x11,
    1,
    3,
    0x11,
    1,
  ]);
  const dcCounts = Array<number>(16).fill(0);
  dcCounts[3] = 12;
  const acCounts = Array<number>(16).fill(0);
  acCounts[7] = AC_VALUES.length;
  yield segment(0xc4, [
    0,
    ...dcCounts,
    ...Array.from({ length: 12 }, (_, i) => i),
    0x10,
    ...acCounts,
    ...AC_VALUES,
  ]);
  yield segment(0xda, [3, 1, 0, 2, 0, 3, 0, 0, 63, 0]);
  const writer = new BitWriter();
  const previous = [0, 0, 0];
  const band: Uint8Array<ArrayBuffer>[] = [];
  let count = 0;
  const encodeBand = (): void => {
    for (let left = 0; left < width; left += 8) {
      const channels = [
        new Float64Array(64),
        new Float64Array(64),
        new Float64Array(64),
      ];
      for (let y = 0; y < 8; y++)
        for (let x = 0; x < 8; x++) {
          const row = band[Math.min(y, band.length - 1)]!;
          const offset = Math.min(left + x, width - 1) * 4;
          const r = row[offset]!,
            g = row[offset + 1]!,
            b = row[offset + 2]!;
          channels[0]![y * 8 + x] = 0.299 * r + 0.587 * g + 0.114 * b - 128;
          channels[1]![y * 8 + x] = -0.168736 * r - 0.331264 * g + 0.5 * b;
          channels[2]![y * 8 + x] = 0.5 * r - 0.418688 * g - 0.081312 * b;
        }
      for (let c = 0; c < 3; c++)
        previous[c] = block(
          writer,
          transform(channels[c]!, tables[c === 0 ? 0 : 1]!),
          previous[c]!,
        );
    }
    band.length = 0;
  };
  for await (const row of rows) {
    if (signal?.aborted) throw new EngineError("CANCELLED");
    if (
      !(row instanceof Uint8Array) ||
      row.length !== width * 4 ||
      count >= height
    )
      throw new EngineError("INVALID_IMAGE");
    for (let i = 3; i < row.length; i += 4)
      if (row[i] !== 255) throw new EngineError("INVALID_IMAGE");
    band.push(row.slice());
    count++;
    if (band.length === 8 || count === height) {
      encodeBand();
      for (const chunk of writer.take(true)) yield chunk;
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
  if (count !== height) throw new EngineError("INVALID_IMAGE");
  if (signal?.aborted) throw new EngineError("CANCELLED");
  writer.finish();
  for (const chunk of writer.take(true)) yield chunk;
  yield new Uint8Array([255, 217]);
}
