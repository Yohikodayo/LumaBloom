import { describe, expect, it } from "vitest";
import { linearToSrgb, srgbToLinear } from "../../src/engine/color/srgb";

describe("sRGB 轉換", () => {
  it("8-bit 全範圍往返誤差小於 1e-12", () => {
    for (let i = 0; i <= 255; i++) {
      const encoded = i / 255;
      expect(
        Math.abs(linearToSrgb(srgbToLinear(encoded)) - encoded),
      ).toBeLessThan(1e-12);
    }
  });
  it("驗證已知參考值與轉折點", () => {
    expect(srgbToLinear(0.5)).toBeCloseTo(0.21404114048223255, 12);
    expect(srgbToLinear(0)).toBe(0);
    expect(srgbToLinear(1)).toBe(1);
    expect(linearToSrgb(0.0031308)).toBeCloseTo(0.040449936, 10);
  });
});
