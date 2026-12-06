import { describe, expect, it } from "vitest";
import {
  encodeJpeg,
  jpegWorkingBytes,
} from "../../src/engine/encoding/jpeg-encoder";
import { inspectImage } from "../../src/engine/decode/inspect-image";
import { fixture } from "../helpers/fixtures";
import { join } from "../helpers/encoded-fixtures";

describe("JPEG 串流編碼結構", () => {
  it("三種品質均保持奇數原圖尺寸並具有完整 JFIF／EOI", async () => {
    const image = fixture("gradient", 19, 11);
    for (const quality of [100, 75, 50] as const) {
      const rows = async function* () {
        for (let y = 0; y < image.height; y++)
          yield new Uint8Array(
            image.rgba.slice(y * image.width * 4, (y + 1) * image.width * 4),
          );
      };
      const parts: Uint8Array[] = [];
      for await (const part of encodeJpeg(
        19,
        11,
        rows(),
        quality,
        jpegWorkingBytes(19),
      ))
        parts.push(part);
      const output = join(parts);
      expect(inspectImage(output)).toMatchObject({
        format: "jpeg",
        width: 19,
        height: 11,
        hasAlpha: false,
      });
      expect([...output.slice(-2)]).toEqual([255, 217]);
    }
  });
  it("拒絕 alpha、缺列、格式尺寸限制與資源不足", async () => {
    async function collect(
      rows: Uint8Array<ArrayBuffer>[],
      width = 1,
      height = 1,
      budget = jpegWorkingBytes(1),
    ) {
      const source = async function* () {
        yield* rows;
      };
      for await (const part of encodeJpeg(width, height, source(), 100, budget))
        void part;
    }
    await expect(collect([new Uint8Array([0, 0, 0, 0])])).rejects.toMatchObject(
      { code: "INVALID_IMAGE" },
    );
    await expect(collect([])).rejects.toMatchObject({ code: "INVALID_IMAGE" });
    await expect(collect([], 65536)).rejects.toMatchObject({
      code: "INVALID_IMAGE",
    });
    await expect(collect([], 1, 1, 1)).rejects.toMatchObject({
      code: "RESOURCE_BUDGET_EXCEEDED",
    });
  });
  it("取消會停止來源，不產生成功結尾", async () => {
    const controller = new AbortController();
    controller.abort();
    async function consume() {
      const rows = async function* () {
        yield new Uint8Array([0, 0, 0, 255]);
      };
      for await (const part of encodeJpeg(
        1,
        1,
        rows(),
        100,
        jpegWorkingBytes(1),
        controller.signal,
      ))
        void part;
    }
    await expect(consume()).rejects.toMatchObject({ code: "CANCELLED" });
  });
});
