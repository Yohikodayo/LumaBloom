import { describe, expect, it, vi } from "vitest";
import { deflateSync } from "node:zlib";
import { inspectImage } from "../../src/engine/decode/inspect-image";
import { decodeImage } from "../../src/engine/decode/decode-image";
import { inflateProfile, validateRgbProfile } from "../../src/engine/decode/icc-profile";
import { iccProfileFixture, jpegMetadataFixture, jpegSegment, join, pngChunk, pngFixture, tiffFixture } from "../helpers/encoded-fixtures";

const segment = (profile: Uint8Array, sequence = 1, count = 1): Uint8Array =>
  jpegSegment(0xe2, join([new TextEncoder().encode("ICC_PROFILE\0"), new Uint8Array([sequence, count]), profile]));
const png = (profile: Uint8Array): Uint8Array<ArrayBuffer> => pngFixture([
  pngChunk("iCCP", join([new TextEncoder().encode("RGB profile\0"), new Uint8Array([0]), deflateSync(profile)])),
]);

describe("RGB ICC 匯入與驗證", () => {
  it("接受數值定義的 matrix/TRC RGB 描述檔，不依名稱判斷 sRGB", () => {
    expect(() => validateRgbProfile(iccProfileFixture())).not.toThrow();
    expect(inspectImage(jpegMetadataFixture([segment(iccProfileFixture())])).color).toBe("icc");
  });
  it("重組多段、逆序的 JPEG ICC 並拒絕缺段或重複段", () => {
    const profile = iccProfileFixture();
    const first = segment(profile.subarray(0, 150), 1, 2), second = segment(profile.subarray(150), 2, 2);
    expect(inspectImage(jpegMetadataFixture([second, first])).color).toBe("icc");
    for (const parts of [[first], [first, first], [first, segment(profile.subarray(150), 2, 3)]])
      expect(() => inspectImage(jpegMetadataFixture(parts))).toThrow("ICC");
  });
  it("有效 ICC 優先於 EXIF 未校準色彩，但沒有描述檔時仍拒絕", () => {
    const exif = jpegSegment(0xe1, join([new TextEncoder().encode("Exif\0\0"), tiffFixture(0xa001, 65535)]));
    expect(inspectImage(jpegMetadataFixture([exif, segment(iccProfileFixture())])).color).toBe("icc");
    expect(() => inspectImage(jpegMetadataFixture([exif]))).toThrow("色彩");
  });
  it("拒絕損壞的描述檔尺寸、簽章、標籤範圍及 gamma", () => {
    for (const offset of [0, 36, 136, 308]) {
      const profile = iccProfileFixture();
      new DataView(profile.buffer).setUint32(offset, 0);
      expect(() => validateRgbProfile(profile)).toThrow("ICC");
    }
    const cmyk = iccProfileFixture(); cmyk.set(new TextEncoder().encode("CMYK"), 16);
    expect(() => validateRgbProfile(cmyk)).toThrow("色彩");
  });
  it("PNG iCCP 有界解壓及驗證，拒絕解壓炸彈、損壞資料與取消", async () => {
    const profile = iccProfileFixture();
    const metadata = inspectImage(png(profile));
    expect(metadata.color).toBe("icc");
    expect(await inflateProfile(metadata.compressedProfile!.slice(), 10_000)).toEqual(profile);
    await expect(inflateProfile(new Uint8Array(deflateSync(profile)), 10)).rejects.toMatchObject({ code: "RESOURCE_BUDGET_EXCEEDED" });
    await expect(inflateProfile(new Uint8Array([0, 1]), 10_000)).rejects.toMatchObject({ code: "INVALID_COLOR_PROFILE" });
    await expect(inflateProfile(new Uint8Array(deflateSync(profile)), 10_000, AbortSignal.abort())).rejects.toMatchObject({ code: "CANCELLED" });
  });
  it("解碼時保留 ICC 原始位元組並啟用瀏覽器色彩轉換", async () => {
    const bytes = png(iccProfileFixture());
    const close = vi.fn(), create = vi.fn(async () => ({ width: 2, height: 2, close }));
    vi.stubGlobal("createImageBitmap", create);
    try {
      const image = await decodeImage(bytes, 100_000);
      const [blob, options] = create.mock.calls[0] as unknown as [Blob, ImageBitmapOptions];
      expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
      expect(options.colorSpaceConversion).toBe("default");
      expect(image.metadata.color).toBe("icc");
      image.dispose(); expect(close).toHaveBeenCalledOnce();
    } finally { vi.unstubAllGlobals(); }
  });
  it("PNG 衝突色彩標記與無效 iCCP 不會靜默忽略", () => {
    const iccp = pngChunk("iCCP", join([new TextEncoder().encode("ICC\0"), new Uint8Array([0]), deflateSync(iccProfileFixture())]));
    expect(() => inspectImage(pngFixture([iccp, pngChunk("sRGB", new Uint8Array([0]))]))).toThrow();
    expect(() => inspectImage(pngFixture([iccp, iccp]))).toThrow();
  });
});
