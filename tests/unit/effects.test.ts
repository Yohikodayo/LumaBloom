import { describe, expect, it } from "vitest";
import { defaultEffects } from "../../shared/defaults/effects";
import {
  isEffectParameters,
  snapshotEffects,
} from "../../shared/validation/effects";
import { thresholdWeight } from "../../src/engine/passes/threshold.pass";
import {
  encodePremultiplied,
  linearPremultiply,
} from "../../src/engine/color/alpha";

describe("效果參數與色彩語意", () => {
  it("快照欄位順序固定，避免復原後誤判為未匯出", () => {
    const value = defaultEffects();
    const reordered = Object.fromEntries(Object.entries(value).reverse());
    expect(JSON.stringify(snapshotEffects(value))).toBe(
      JSON.stringify(snapshotEffects(reordered)),
    );
  });
  it("拒絕錯誤版本、未知欄位、非有限值及越界參數", () => {
    const p = defaultEffects();
    expect(isEffectParameters(p)).toBe(true);
    for (const value of [
      null,
      { ...p, schemaVersion: 2 },
      { ...p, path: "/private" },
      { ...p, intensity: -1 },
      { ...p, radiusPx: 8193 },
      { ...p, threshold: NaN },
      { ...p, exposureEv: Infinity },
      { ...p, colorize: { amount: 1, rgb: [1, -1, 1] } },
    ])
      expect(isEffectParameters(value)).toBe(false);
    const inherited = Object.assign(Object.create({ threshold: 0.5 }), p, {
      path: "/private",
    }) as Record<string, unknown>;
    delete inherited["threshold"];
    expect(isEffectParameters(inherited)).toBe(false);
  });
  it("參數快照不受外部後續修改影響", () => {
    const original = {
      ...defaultEffects(),
      colorize: { amount: 0.5, rgb: [1, 0, 0] },
    };
    const saved = snapshotEffects(original);
    original.colorize.rgb[0] = 0;
    expect(saved.colorize.rgb).toEqual([1, 0, 0]);
    expect(Object.isFrozen(saved)).toBe(true);
    expect(Object.isFrozen(saved.colorize.rgb)).toBe(true);
  });
  it("提高門檻不增加同一亮度的光源貢獻", () => {
    for (const knee of [0, 0.25, 0.5, 1])
      for (let lum = 0; lum <= 100; lum++) {
        let previous = Infinity;
        for (let threshold = 0; threshold <= 100; threshold++) {
          const weight = thresholdWeight(lum / 100, threshold / 100, knee);
          expect(weight).toBeLessThanOrEqual(previous + 1e-12);
          expect(weight).toBeGreaterThanOrEqual(0);
          expect(weight).toBeLessThanOrEqual(1 + 1e-12);
          previous = weight;
        }
      }
  });
  it("透明像素不保留隱藏 RGB，半透明色彩可往返", () => {
    expect(linearPremultiply([1, 0, 0, 0])).toEqual([0, 0, 0, 0]);
    expect(encodePremultiplied([1, 1, 1, 0])).toEqual([0, 0, 0, 0]);
    const encoded = encodePremultiplied(
      linearPremultiply([0.5, 0.25, 0.75, 0.5]),
    );
    [0.5, 0.25, 0.75, 0.5].forEach((v, c) =>
      expect(encoded[c]).toBeCloseTo(v, 12),
    );
  });
});
