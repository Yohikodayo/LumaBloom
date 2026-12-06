import type { PixelImage, RenderOptions } from "../../src/engine/render-engine";

interface BufferImage {
  width: number;
  height: number;
  data: Float64Array;
}
const toLinear = (c: number): number =>
  c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
const toByte = (v: number): number => {
  const c = Math.max(0, Math.min(1, v));
  return Math.round(
    (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255,
  );
};
const sample = (
  image: BufferImage,
  x: number,
  y: number,
  channel: number,
): number =>
  image.data[
    (Math.max(0, Math.min(image.height - 1, y)) * image.width +
      Math.max(0, Math.min(image.width - 1, x))) *
      3 +
      channel
  ]!;

function downsample(image: BufferImage): BufferImage {
  const width = Math.ceil(image.width / 2),
    height = Math.ceil(image.height / 2);
  const data = new Float64Array(width * height * 3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (let c = 0; c < 3; c++) {
        data[(y * width + x) * 3 + c] =
          (sample(image, x * 2, y * 2, c) +
            sample(image, x * 2 + 1, y * 2, c) +
            sample(image, x * 2, y * 2 + 1, c) +
            sample(image, x * 2 + 1, y * 2 + 1, c)) /
          4;
      }
  return { width, height, data };
}

function convolve(
  image: BufferImage,
  radius: number,
  direction: readonly [number, number],
  dispersion = 0,
): BufferImage {
  const data = new Float64Array(image.data.length);
  for (let c = 0; c < 3; c++) {
    const channelRadius = radius * [1 + 0.35 * dispersion, 1, 1 - 0.35 * dispersion][c]!;
    const n = Math.ceil(channelRadius);
    const sigma = Math.max(channelRadius / 3, 0.5);
    const weights = Array.from({ length: n * 2 + 1 }, (_, i) => Math.exp(-0.5 * ((i - n) / sigma) ** 2));
    const total = weights.reduce((sum, value) => sum + value, 0);
    for (let y = 0; y < image.height; y++)
      for (let x = 0; x < image.width; x++) {
        let sum = 0;
        for (let i = -n; i <= n; i++) sum += weights[i + n]! * bilinear(image, x + i * direction[0], y + i * direction[1], c);
        data[(y * image.width + x) * 3 + c] = sum / total;
      }
  }
  return { width: image.width, height: image.height, data };
}

function bilinear(image: BufferImage, x: number, y: number, c: number): number {
  const left = Math.floor(x),
    top = Math.floor(y),
    fx = x - left,
    fy = y - top;
  return (
    (sample(image, left, top, c) * (1 - fx) +
      sample(image, left + 1, top, c) * fx) *
      (1 - fy) +
    (sample(image, left, top + 1, c) * (1 - fx) +
      sample(image, left + 1, top + 1, c) * fx) *
      fy
  );
}

/**
 * 獨立 Float64 CPU 數值參考，只用於合成影像驗證，不作產品引擎或 GPU fallback。
 * 不模擬半精度量化，GPU 差異由明定的 8-bit 誤差容差檢查。
 */
function referenceOne(
  image: PixelImage,
  options: RenderOptions,
  glowOnly = false,
): Uint8ClampedArray<ArrayBuffer> | Float64Array<ArrayBuffer> {
  const p = options.parameters;
  const base = new Float64Array(image.width * image.height * 3);
  const bright: BufferImage = {
    width: image.width,
    height: image.height,
    data: new Float64Array(base.length),
  };
  for (let i = 0; i < image.width * image.height; i++) {
    const a = image.rgba[i * 4 + 3]! / 255;
    const r = toLinear(image.rgba[i * 4]! / 255),
      g = toLinear(image.rgba[i * 4 + 1]! / 255),
      b = toLinear(image.rgba[i * 4 + 2]! / 255);
    const lum = r * 0.2126 + g * 0.7152 + b * 0.0722;
    const knee = p.threshold * p.softKnee;
    const soft = Math.min(Math.max(lum - p.threshold + knee, 0), 2 * knee);
    const weight =
      lum > 0
        ? Math.max(
            lum - p.threshold,
            knee > 0 ? (soft * soft) / (4 * knee) : 0,
          ) / lum
        : 0;
    [r, g, b].forEach((channel, c) => {
      base[i * 3 + c] = channel * a;
      bright.data[i * 3 + c] = channel * a * weight * (options.mask?.[i] ?? 1);
    });
  }
  const advanced = p.advanced ?? { mode: "diffuse", hazeAmount: 0, dispersionAmount: 0, rotationDeg: 0, streakDetail: 0.5 };
  let scale = 1;
  while (Math.ceil(Math.ceil(p.radiusPx * (options.pixelScale ?? 1) / (4 * scale)) * (1 + 0.35 * advanced.dispersionAmount)) > 32) scale *= 2;
  const radius = Math.ceil(p.radiusPx * (options.pixelScale ?? 1) / (4 * scale));
  const levels = [bright];
  const start = Math.log2(scale), length = start + (advanced.hazeAmount > 0 ? 4 : 3);
  for (let i = 1; i < length; i++) levels.push(downsample(levels[i - 1]!));
  const angle = advanced.rotationDeg * Math.PI / 180, streak = advanced.mode === "streak";
  const narrow = Math.ceil(radius * (1 - advanced.streakDetail) * 0.2);
  const blurred = levels.slice(start).map(level => convolve(
    convolve(level, radius, streak ? [Math.cos(angle), Math.sin(angle)] : [1, 0], advanced.dispersionAmount),
    streak ? narrow : radius, streak ? [-Math.sin(angle), Math.cos(angle)] : [0, 1], advanced.dispersionAmount,
  ));
  const output = glowOnly ? new Float64Array(image.width * image.height * 4) : new Uint8ClampedArray(image.width * image.height * 4);
  const background = (options.background ?? [0, 0, 0]).map(toLinear);
  const tint = p.colorize.rgb.map(toLinear);
  for (let y = 0; y < image.height; y++)
    for (let x = 0; x < image.width; x++) {
      const i = y * image.width + x;
      const a = image.rgba[i * 4 + 3]! / 255;
      const glow = [0, 1, 2].map((c) =>
        radius === 0
          ? sample(blurred[0]!, x, y, c)
          : bilinear(blurred[0]!, (x + 0.5) / scale - 0.5, (y + 0.5) / scale - 0.5, c) * 0.5 +
            bilinear(blurred[1]!, (x + 0.5) / (2 * scale) - 0.5, (y + 0.5) / (2 * scale) - 0.5, c) *
              0.3 +
            bilinear(blurred[2]!, (x + 0.5) / (4 * scale) - 0.5, (y + 0.5) / (4 * scale) - 0.5, c) *
              0.2 + (advanced.hazeAmount > 0 ? bilinear(blurred[3]!, (x + 0.5) / (8 * scale) - 0.5, (y + 0.5) / (8 * scale) - 0.5, c) * advanced.hazeAmount * 0.8 : 0),
      );
      const lum = glow[0]! * 0.2126 + glow[1]! * 0.7152 + glow[2]! * 0.0722;
      const preserve = options.preserveAlpha ?? true;
      for (let c = 0; c < 3; c++) {
        const light = ((1 - p.colorize.amount) * glow[c]! + p.colorize.amount * lum * tint[c]!) * p.intensity * 2 ** p.exposureEv;
        if (glowOnly) { output[i * 4 + c] = light; continue; }
        const value =
          base[i * 3 + c]! +
          ((1 - p.colorize.amount) * glow[c]! +
            p.colorize.amount * lum * tint[c]!) *
            p.intensity *
            2 ** p.exposureEv *
            (preserve ? a : 1);
        output[i * 4 + c] = preserve
          ? a === 0
            ? 0
            : p.intensity === 0
              ? image.rgba[i * 4 + c]!
              : toByte(value / a)
          : toByte(value + background[c]! * (1 - a));
      }
      if (!glowOnly) output[i * 4 + 3] = preserve ? image.rgba[i * 4 + 3]! : 255;
    }
  return output;
}

/** 獨立 Float64 多層參考：來源只加一次，各層光效均由同一原圖產生。 */
export function referenceRender(image: PixelImage, options: RenderOptions): Uint8ClampedArray<ArrayBuffer> {
  if (options.layers === undefined) return referenceOne(image, options) as Uint8ClampedArray<ArrayBuffer>;
  const total = new Float64Array(image.width * image.height * 4);
  for (const layer of options.layers) {
    const light = referenceOne(image, { ...options, layers: undefined, parameters: layer.parameters, mask: layer.mask }, true);
    for (let i = 0; i < total.length; i++) total[i] = total[i]! + light[i]!;
  }
  const result = new Uint8ClampedArray(total.length), background = (options.background ?? [0, 0, 0]).map(toLinear), preserve = options.preserveAlpha ?? true;
  for (let i = 0; i < total.length; i += 4) {
    const alpha = image.rgba[i + 3]! / 255;
    for (let c = 0; c < 3; c++) {
      if (preserve && alpha === 0) result[i + c] = 0;
      else if (preserve && total[i + c] === 0) result[i + c] = image.rgba[i + c]!;
      else {
        const base = toLinear(image.rgba[i + c]! / 255) * alpha;
        result[i + c] = toByte(preserve ? (base + total[i + c]! * alpha) / alpha : base + total[i + c]! + background[c]! * (1 - alpha));
      }
    }
    result[i + 3] = preserve ? image.rgba[i + 3]! : 255;
  }
  return result;
}

/** 回傳以 8-bit 通道值為單位的最大誤差與 RMSE。 */
export function comparePixels(
  actual: Uint8ClampedArray | Uint8Array,
  expected: Uint8ClampedArray | Uint8Array,
): { max: number; rmse: number } {
  if (actual.length !== expected.length || actual.length === 0)
    throw new Error("COMPARISON_SIZE_MISMATCH");
  let max = 0,
    square = 0;
  for (let i = 0; i < actual.length; i++) {
    const delta = Math.abs(actual[i]! - expected[i]!);
    max = Math.max(max, delta);
    square += delta * delta;
  }
  return { max, rmse: Math.sqrt(square / actual.length) };
}
