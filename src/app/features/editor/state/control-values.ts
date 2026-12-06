export interface HsvColor { h: number; s: number; v: number }
type Color = readonly [number, number, number];

/** sRGB 目標色的 HSV 表示；H 為角度，S/V 為百分比，不改變引擎的線性色彩語意。 */
export function rgbToHsv([r, g, b]: Color): HsvColor {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), delta = max - min;
  let h = 0;
  if (delta) {
    h = max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4;
    h = ((h * 60) % 360 + 360) % 360;
  }
  return { h, s: max ? delta / max * 100 : 0, v: max * 100 };
}

/** HSV 控制項轉為非預乘 sRGB 0–1，之後由既有引擎轉成線性 RGB。 */
export function hsvToRgb({ h, s, v }: HsvColor): Color {
  if (![h, s, v].every(Number.isFinite)) throw new Error("INVALID_HSV");
  const hue = ((h % 360) + 360) % 360 / 60;
  const value = Math.max(0, Math.min(100, v)) / 100;
  const chroma = value * Math.max(0, Math.min(100, s)) / 100;
  const x = chroma * (1 - Math.abs(hue % 2 - 1)), m = value - chroma;
  const colors: Color[] = [[chroma, x, 0], [x, chroma, 0], [0, chroma, x], [0, x, chroma], [x, 0, chroma], [chroma, 0, x]];
  const rgb = colors[Math.floor(hue)]!;
  return [rgb[0] + m, rgb[1] + m, rgb[2] + m];
}

/** 半徑比例以原圖短邊為分母，與預覽尺寸、視角及縮放比例無關。 */
export function radiusPercent(radiusPx: number, width: number, height: number): number {
  return radiusPx / Math.min(width, height) * 100;
}
export function radiusPixels(percent: number, width: number, height: number): number {
  return percent / 100 * Math.min(width, height);
}
