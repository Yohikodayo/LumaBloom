import { describe, expect, it, vi } from "vitest";
import { inspectImage } from "../../src/engine/decode/inspect-image";
import { crc32 } from "../../src/engine/formats/png";
import { decodeImage } from "../../src/engine/decode/decode-image";
import {
  jpegMetadataFixture,
  jpegSegment,
  join,
  pngChunk,
  pngFixture,
  tiffFixture,
} from "../helpers/encoded-fixtures";

describe("來源格式、方向與色彩檢查", () => {
  it("驗證 CRC 的已知參考值，接受完整 PNG 簽章與 IHDR", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    expect(inspectImage(pngFixture())).toEqual({
      format: "png",
      width: 2,
      height: 2,
      orientation: 1,
      hasAlpha: true,
      color: "srgb-assumed",
    });
  });
  it("接受標準 sRGB 標記，不假裝處理未知描述檔", () => {
    expect(
      inspectImage(pngFixture([pngChunk("sRGB", new Uint8Array([0]))])).color,
    ).toBe("srgb-tagged");
    expect(() =>
      inspectImage(pngFixture([pngChunk("iCCP", new Uint8Array([0]))])),
    ).toThrow("色彩");
    expect(() =>
      inspectImage(
        pngFixture([pngChunk("gAMA", new Uint8Array([0, 0, 0, 1]))]),
      ),
    ).toThrow("色彩");
    const icc = new TextEncoder().encode("ICC_PROFILE\0\u0001\u0001");
    expect(() =>
      inspectImage(jpegMetadataFixture([jpegSegment(0xe2, icc)])),
    ).toThrow("色彩");
  });
  it("JPEG 與 PNG EXIF 讀取 1–8 方向並拒絕越界", () => {
    for (let orientation = 1; orientation <= 8; orientation++) {
      const exif = tiffFixture(0x112, orientation);
      const jpeg = jpegMetadataFixture([
        jpegSegment(0xe1, join([new TextEncoder().encode("Exif\0\0"), exif])),
      ]);
      expect(inspectImage(jpeg).orientation).toBe(orientation);
      expect(
        inspectImage(pngFixture([pngChunk("eXIf", exif)])).orientation,
      ).toBe(orientation);
    }
    expect(() =>
      inspectImage(pngFixture([pngChunk("eXIf", tiffFixture(0x112, 9))])),
    ).toThrow("影像");
  });
  it("拒絕截斷、錯誤 CRC、重複必要標記與偽造簽章", () => {
    const valid = pngFixture();
    const corrupted = valid.slice();
    corrupted[corrupted.length - 1] = corrupted[corrupted.length - 1]! ^ 1;
    for (const bytes of [
      new Uint8Array(),
      new TextEncoder().encode("not-an-image.png"),
      valid.slice(0, -1),
      corrupted,
      pngFixture([
        pngChunk("sRGB", new Uint8Array([0])),
        pngChunk("sRGB", new Uint8Array([0])),
      ]),
      jpegMetadataFixture().slice(0, -1),
    ])
      expect(() => inspectImage(bytes)).toThrow("影像");
  });
  it("JPEG 中繼資料檢查不等同實際解碼驗收", () => {
    expect(inspectImage(jpegMetadataFixture())).toMatchObject({
      format: "jpeg",
      width: 3,
      height: 2,
      hasAlpha: false,
    });
  });
  it("依資源預算拒絕工作，不先呼叫解碼器", async () => {
    const create = vi.fn();
    vi.stubGlobal("createImageBitmap", create);
    try {
      await expect(decodeImage(pngFixture(), 1)).rejects.toMatchObject({
        code: "RESOURCE_BUDGET_EXCEEDED",
      });
      expect(create).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("解碼取消後關閉 bitmap，方向尺寸不一致時也釋放", async () => {
    const close = vi.fn();
    const controller = new AbortController();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => {
        controller.abort();
        return { width: 2, height: 2, close };
      }),
    );
    try {
      await expect(
        decodeImage(pngFixture(), 100_000, controller.signal),
      ).rejects.toMatchObject({ code: "CANCELLED" });
      expect(close).toHaveBeenCalledOnce();
      close.mockClear();
      vi.stubGlobal(
        "createImageBitmap",
        vi.fn(async () => ({ width: 1, height: 2, close })),
      );
      await expect(decodeImage(pngFixture(), 100_000)).rejects.toMatchObject({
        code: "INVALID_IMAGE",
      });
      expect(close).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
