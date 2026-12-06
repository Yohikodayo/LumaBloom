import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  encodePng,
  pngWorkingBytes,
} from "../../src/engine/encoding/png-encoder";
import { inspectImage } from "../../src/engine/decode/inspect-image";
import { fixture } from "../helpers/fixtures";
import { join } from "../helpers/encoded-fixtures";

describe("串流 PNG 編碼原型", () => {
  it("以原圖尺寸輸出 sRGB RGBA，解壓後每列與來源逐位元組相同", async () => {
    const image = fixture("transparent", 37, 19);
    async function* rows() {
      for (let y = 0; y < image.height; y++)
        yield new Uint8Array(
          image.rgba.slice(y * image.width * 4, (y + 1) * image.width * 4),
        );
    }
    const parts: Uint8Array[] = [];
    for await (const part of encodePng(
      image.width,
      image.height,
      rows(),
      pngWorkingBytes(image.width),
    ))
      parts.push(part);
    const output = join(parts);
    expect(inspectImage(output)).toMatchObject({
      format: "png",
      width: 37,
      height: 19,
      hasAlpha: true,
      color: "srgb-tagged",
    });
    const view = new DataView(output.buffer);
    const idat: Uint8Array[] = [];
    for (let position = 8; position < output.length;) {
      const length = view.getUint32(position);
      const type = String.fromCharCode(
        ...output.subarray(position + 4, position + 8),
      );
      if (type === "IDAT")
        idat.push(output.subarray(position + 8, position + 8 + length));
      position += length + 12;
    }
    const raw = inflateSync(join(idat));
    expect(raw.length).toBe((image.width * 4 + 1) * image.height);
    for (let y = 0; y < image.height; y++) {
      const offset = y * (image.width * 4 + 1);
      expect(raw[offset]).toBe(0);
      expect([
        ...raw.subarray(offset + 1, offset + 1 + image.width * 4),
      ]).toEqual([
        ...image.rgba.subarray(y * image.width * 4, (y + 1) * image.width * 4),
      ]);
    }
  });
  it("拒絕錯誤列寬、缺列、多列與資源不足，不產生成功的 IEND", async () => {
    async function collect(
      rows: Uint8Array<ArrayBuffer>[],
      budget = pngWorkingBytes(1),
    ): Promise<void> {
      const parts: Uint8Array[] = [];
      async function* source() {
        yield* rows;
      }
      for await (const part of encodePng(1, 1, source(), budget))
        parts.push(part);
    }
    await expect(collect([new Uint8Array(3)])).rejects.toMatchObject({
      code: "INVALID_IMAGE",
    });
    await expect(collect([])).rejects.toMatchObject({ code: "INVALID_IMAGE" });
    await expect(
      collect([new Uint8Array(4), new Uint8Array(4)]),
    ).rejects.toMatchObject({ code: "INVALID_IMAGE" });
    await expect(collect([new Uint8Array(4)], 1)).rejects.toMatchObject({
      code: "RESOURCE_BUDGET_EXCEEDED",
    });
  });
  it("取消會停止來源並清理壓縮工作", async () => {
    const controller = new AbortController();
    let cleaned = false;
    async function* rows() {
      try {
        controller.abort();
        yield new Uint8Array(4);
      } finally {
        cleaned = true;
      }
    }
    async function consume() {
      for await (const part of encodePng(
        1,
        1,
        rows(),
        pngWorkingBytes(1),
        controller.signal,
      ))
        void part;
    }
    await expect(consume()).rejects.toMatchObject({ code: "CANCELLED" });
    expect(cleaned).toBe(true);
  });
});
