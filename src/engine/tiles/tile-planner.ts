import { EngineError } from "../errors";
import { bloomGeometry } from "./bloom-geometry";
import type { AdvancedEffects } from "../../../shared/contracts/effects";
import { MAX_GLOW_LAYERS } from "../../../shared/contracts/editor";
import { isEffectParameters } from "../../../shared/validation/effects";

/** 所有矩形以原圖左上角為原點，單位為像素，右／下邊界不含在內。 */
export interface PixelRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
export interface RenderTile {
  readonly output: PixelRect;
  readonly input: PixelRect;
}
export interface TilePlanOptions {
  readonly width: number;
  readonly height: number;
  readonly radiusPx: number;
  readonly maxTextureSize: number;
  /** 單一區塊的 CPU／GPU 暫時資源預算；原圖解碼與編碼器需另計。 */
  readonly workingBudgetBytes: number;
  readonly preferredTileSize?: number;
  readonly preferredTileHeight?: number;
  readonly advanced?: AdvancedEffects;
  readonly layers?: readonly import("../../../shared/contracts/effects").EffectParameters[];
}

export const PYRAMID_SCALES = Object.freeze([1, 2, 4] as const);

/** 三尺度核寬共用 ceil(radiusPx / 4)，在原圖分別覆蓋約 1/4、1/2、1 倍半徑。 */
export function kernelRadius(radiusPx: number, pixelScale = 1): number {
  return bloomGeometry(radiusPx, pixelScale).radius;
}

/** 累計最粗層的降採樣覆蓋、有限模糊核與雙線性上採樣支援範圍，採保守整數邊界。 */
export function filterSupportPx(radiusPx: number, pixelScale = 1, advanced?: AdvancedEffects): number {
  return bloomGeometry(radiusPx, pixelScale, advanced).support;
}

/** 估算所有同時保留的紋理、CPU 輸入、遮罩、讀回與對齊餘裕，不含原圖／最終編碼緩衝。 */
export function estimateTileBytes(width: number, height: number, layerCount?: number): number {
  if (layerCount !== undefined && (!Number.isInteger(layerCount) || layerCount < 0 || layerCount > MAX_GLOW_LAYERS))
    throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
  const bytes = checkedPixelCount(width, height) * (layerCount === undefined ? 80 : 128 + layerCount * 4);
  if (!Number.isSafeInteger(bytes)) throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
  return bytes;
}

/** 按實際存活資源估算：重疊區只保留擷取／金字塔，有效中心才配置光效讀回與累加。 */
export function estimateRenderTileBytes(width: number, height: number, output: Pick<PixelRect, "width" | "height">, layers?: readonly import("../../../shared/contracts/effects").EffectParameters[], parameters?: import("../../../shared/contracts/effects").EffectParameters, pixelScale = 1): number {
  if (layers && layers.length > MAX_GLOW_LAYERS) throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
  const values = (layers ?? (parameters ? [parameters] : [])).filter(p => p.intensity > 0);
  const fullBlur = values.some(p => bloomGeometry(p.radiusPx, pixelScale, p.advanced).scale === 1);
  const inputBytes = layers === undefined ? (fullBlur ? 72 : 48) : (fullBlur ? 72 : 32) + 4 * layers.length;
  const bytes = checkedPixelCount(width, height) * inputBytes + checkedPixelCount(output.width, output.height) * 96;
  if (!Number.isSafeInteger(bytes)) throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
  return bytes;
}

/** 驗證安全整數與可表示的像素數，不設定產品級解析度配額。 */
export function checkedPixelCount(width: number, height: number): number {
  const count = width * height;
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1 ||
    !Number.isSafeInteger(count * 80)
  )
    throw new EngineError("INVALID_IMAGE");
  return count;
}

/**
 * 依橫列惰性產生區塊。輸入邊界對齊全圖 4 像素格線，避免每塊重建不同金字塔相位。
 * GPU 上限只限制區塊，不限制原圖尺寸；不足以容納重疊區時回報資源錯誤。
 */
export function* planTiles(options: TilePlanOptions): Generator<RenderTile> {
  if (options.layers !== undefined && (!Array.isArray(options.layers) || options.layers.length > MAX_GLOW_LAYERS || options.layers.some(p => !isEffectParameters(p))))
    throw new EngineError("INVALID_EFFECT_PARAMETERS");
  checkedPixelCount(options.width, options.height);
  const geometries = options.layers === undefined ? [bloomGeometry(options.radiusPx, 1, options.advanced)]
    : options.layers.some(p => p.intensity > 0) ? options.layers.filter(p => p.intensity > 0).map(p => bloomGeometry(p.radiusPx, 1, p.advanced)) : [bloomGeometry(0)];
  const halo = Math.max(...geometries.map(g => g.support)), grid = Math.max(...geometries.map(g => g.grid));
  const preferred = options.preferredTileSize ?? 1024;
  const preferredHeight = options.preferredTileHeight ?? preferred;
  if (![options.maxTextureSize, options.workingBudgetBytes, preferred, preferredHeight].every(v => Number.isSafeInteger(v) && v > 0)) throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
  const parameters = { schemaVersion: 1 as const, radiusPx: options.radiusPx, threshold: 0.6, softKnee: 0.5, intensity: 1, exposureEv: 0, colorize: { rgb: [1, 1, 1] as const, amount: 0 }, advanced: options.advanced };
  const fits = (width: number, height: number): boolean => {
    const inputWidth = Math.min(options.width, width + 2 * halo + 2 * (grid - 1));
    const inputHeight = Math.min(options.height, height + 2 * halo + 2 * (grid - 1));
    return inputWidth <= options.maxTextureSize && inputHeight <= options.maxTextureSize && estimateRenderTileBytes(inputWidth, inputHeight, { width, height }, options.layers, parameters) <= options.workingBudgetBytes;
  };
  let step = Math.min(preferred, options.width), heightStep = Math.min(preferredHeight, options.height);
  // 只縮小有效中心，不縮小光效半徑；矩形頻帶不必塞進同邊長的正方形。
  while (!fits(step, heightStep)) {
    if (step === 1 && heightStep === 1) throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
    if (step >= heightStep && step > 1) step = Math.max(1, Math.floor(step / 2));
    else heightStep = Math.max(1, Math.floor(heightStep / 2));
  }
  for (let y = 0; y < options.height; y += heightStep) {
    for (let x = 0; x < options.width; x += step) {
      const width = Math.min(step, options.width - x);
      const height = Math.min(heightStep, options.height - y);
      const left = Math.max(0, Math.floor((x - halo) / grid) * grid);
      const top = Math.max(0, Math.floor((y - halo) / grid) * grid);
      const right = Math.min(
        options.width,
        Math.ceil((x + width + halo) / grid) * grid,
      );
      const bottom = Math.min(
        options.height,
        Math.ceil((y + height + halo) / grid) * grid,
      );
      const input = {
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
      };
      if (
        input.width > options.maxTextureSize ||
        input.height > options.maxTextureSize ||
        estimateRenderTileBytes(input.width, input.height, { width, height }, options.layers, parameters) >
          options.workingBudgetBytes
      )
        throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
      yield { input, output: { x, y, width, height } };
    }
  }
}
