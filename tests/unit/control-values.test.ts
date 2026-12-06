import { describe, expect, it } from "vitest";
import { hsvToRgb, rgbToHsv, radiusPercent, radiusPixels } from "../../src/app/features/editor/state/control-values";

describe("參考介面的原圖單位與 HSV 著色", () => {
  it("半徑百分比依原圖短邊換算，橫圖／直圖語意一致", () => {
    expect(radiusPercent(96, 640, 480)).toBe(20);
    expect(radiusPercent(96, 480, 640)).toBe(20);
    expect(radiusPixels(20, 640, 480)).toBe(96);
    expect(radiusPixels(radiusPercent(128, 3453, 3456), 3453, 3456)).toBeCloseTo(128, 12);
  });
  it("原色與無色相來源有明確 HSV 數值", () => {
    expect(rgbToHsv([1, 0, 0])).toEqual({ h: 0, s: 100, v: 100 });
    expect(rgbToHsv([0, 1, 0]).h).toBe(120);
    expect(rgbToHsv([0, 0, 1]).h).toBe(240);
    expect(rgbToHsv([0, 0, 0])).toEqual({ h: 0, s: 0, v: 0 });
    expect(rgbToHsv([1, 1, 1])).toEqual({ h: 0, s: 0, v: 100 });
  });
  it("HSV 不修改色彩空間，往返維持 sRGB 目標色", () => {
    for (const rgb of [[0.9, 0.2, 0.5], [0.1, 0.8, 0.4], [0.25, 0.1, 0.9]] as const) {
      const result = hsvToRgb(rgbToHsv(rgb));
      result.forEach((value, i) => expect(value).toBeCloseTo(rgb[i]!, 12));
    }
  });
  it("色相端點一致、範圍裁切且拒絕非有限值", () => {
    expect(hsvToRgb({ h: 360, s: 100, v: 100 })).toEqual([1, 0, 0]);
    expect(hsvToRgb({ h: 0, s: 200, v: 200 })).toEqual([1, 0, 0]);
    expect(() => hsvToRgb({ h: NaN, s: 50, v: 50 })).toThrow();
  });
});
