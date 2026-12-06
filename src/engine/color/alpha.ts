import { linearToSrgb, srgbToLinear } from "./srgb";

export type Rgba = readonly [number, number, number, number];

/** sRGB 非預乘 0–1 RGBA 轉為線性預乘 RGB；全透明隱藏 RGB 必須歸零。 */
export function linearPremultiply([r, g, b, a]: Rgba): Rgba {
  return [srgbToLinear(r) * a, srgbToLinear(g) * a, srgbToLinear(b) * a, a];
}

/** 線性預乘 RGB 轉回非預乘 sRGB，輸出前裁切高光，避免 alpha 為零時除以零。 */
export function encodePremultiplied([r, g, b, a]: Rgba): Rgba {
  if (a <= 0) return [0, 0, 0, 0];
  const encode = (v: number): number =>
    linearToSrgb(Math.min(1, Math.max(0, v / a)));
  return [encode(r), encode(g), encode(b), a];
}
