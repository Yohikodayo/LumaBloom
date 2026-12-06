/** 將 0–1 的 sRGB 通道轉為線性 RGB；來源 alpha 不套用此函式。 */
export function srgbToLinear(value: number): number {
  return value <= 0.04045
    ? value / 12.92
    : Math.pow((value + 0.055) / 1.055, 2.4);
}

/** 將線性 RGB 通道轉回 sRGB；輸出前另由合成流程裁切至 0–1。 */
export function linearToSrgb(value: number): number {
  return value <= 0.0031308
    ? value * 12.92
    : 1.055 * Math.pow(value, 1 / 2.4) - 0.055;
}
