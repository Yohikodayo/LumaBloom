import { EngineError } from "../errors";
import type { FloatImage, RenderEngine, RenderOptions } from "../render-engine";
import { bloomGeometry } from "./bloom-geometry";
import { estimateRenderTileBytes, planTiles, type PixelRect, type RenderTile } from "./tile-planner";
import type { TileSource } from "./tile-renderer";

export type StreamingEngine = Pick<RenderEngine, "capabilities" | "prepareBright" | "blurBright" | "samplePrepared" | "renderGlow" | "finishGlow">;
interface Field { readonly scale: number; readonly levels: readonly FloatImage[]; readonly bytes: number; }

/**
 * 以完整寬度的有限頻帶累加光效，逐層處理，不要求所有圖層的浮點場同時常駐。
 * 小範圍層各自讀取自身 overlap；寬光暈以全圖對齊金字塔運算，快取不足時釋放舊層並在下個頻帶重算。
 */
export async function renderStreamedTiles(engine: StreamingEngine, source: TileSource, options: RenderOptions, sink: (tile: RenderTile, pixels: Uint8ClampedArray) => Promise<void>, preferredTileSize = 1024, preferredTileHeight = 128): Promise<void> {
  const layers = options.layers ?? [{ parameters: options.parameters }];
  const budget = options.workingBudgetBytes;
  const maxTextureSize = Math.min(engine.capabilities.maxTextureSize, engine.capabilities.maxViewportWidth, engine.capabilities.maxViewportHeight);
  const check = (): void => { if (options.signal?.aborted) throw new EngineError("CANCELLED"); };
  check();
  if (![budget, preferredTileSize, preferredTileHeight].every(v => Number.isSafeInteger(v) && v > 0)) throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
  const descriptors = layers.map((layer, index) => {
    const geometry = bloomGeometry(layer.parameters.radiusPx, 1, layer.parameters.advanced);
    const width = Math.ceil(source.width / geometry.scale), height = Math.ceil(source.height / geometry.scale);
    let local = true;
    try { planTiles({ width: source.width, height: source.height, radiusPx: 0, layers: [layer.parameters], maxTextureSize, workingBudgetBytes: Math.floor(budget / 2), preferredTileHeight }).next(); }
    catch (error) { if (error instanceof EngineError && error.code === "RESOURCE_BUDGET_EXCEEDED") local = false; else throw error; }
    // 不把所有 scale>1 的層一律展開全圖；中小半徑的大照片使用局部區塊更省記憶體。
    const prepared = layer.parameters.intensity > 0 && geometry.scale > 1 && width <= maxTextureSize && height <= maxTextureSize && (!local || width * height * 80 < budget * 0.4);
    return { index, parameters: layer.parameters, geometry, width, height, prepared };
  }).filter(layer => layer.parameters.intensity > 0);
  const inputFor = (output: PixelRect, geometry: ReturnType<typeof bloomGeometry>): PixelRect => {
    const { grid, support } = geometry;
    const x = Math.max(0, Math.floor((output.x - support) / grid) * grid), y = Math.max(0, Math.floor((output.y - support) / grid) * grid);
    return { x, y, width: Math.min(source.width, Math.ceil((output.x + output.width + support) / grid) * grid) - x, height: Math.min(source.height, Math.ceil((output.y + output.height + support) / grid) * grid) - y };
  };
  const readLayer = async (rect: PixelRect, index: number) => {
    check();
    const region = source.readLayer ? await source.readLayer(rect, index) : await source.read(rect);
    if (region.image.width !== rect.width || region.image.height !== rect.height) throw new EngineError("INVALID_IMAGE");
    check();
    return { image: region.image, mask: region.mask ?? region.layerMasks?.[index] };
  };
  const cache = new Map<number, Field>();
  let cachedBytes = 0;
  let bandHeight = Math.min(preferredTileHeight, source.height, maxTextureSize, Math.max(1, Math.floor(budget / (source.width * 16 * 8))));
  let step = Math.min(preferredTileSize, source.width, maxTextureSize);
  const layoutFits = (): boolean => {
    const capacity = budget - source.width * bandHeight * 16;
    if (step * bandHeight * 96 > capacity) return false;
    return descriptors.filter(layer => !layer.prepared).every(layer => {
      const width = Math.min(source.width, step + 2 * layer.geometry.support + 2 * (layer.geometry.grid - 1));
      const height = Math.min(source.height, bandHeight + 2 * layer.geometry.support + 2 * (layer.geometry.grid - 1));
      return width <= maxTextureSize && height <= maxTextureSize && estimateRenderTileBytes(width, height, { width: step, height: bandHeight }, [layer.parameters]) <= capacity;
    });
  };
  while (!layoutFits()) {
    if (step > 1) step = Math.max(1, Math.floor(step / 2));
    else if (bandHeight > 1) bandHeight = Math.max(1, Math.floor(bandHeight / 2));
    else throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
  }
  const bandBytes = source.width * bandHeight * 16;
  const capacity = budget - bandBytes;
  /** 快取與暫存共用同一工作預算；不按圖層總數強制保留所有 GPU 副本。 */
  const reserve = (need: number, protect?: number): void => {
    if (!Number.isSafeInteger(need) || need > capacity) throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
    for (const [index, field] of cache) {
      if (cachedBytes + need <= capacity) break;
      if (index === protect) continue;
      cache.delete(index); cachedBytes -= field.bytes;
    }
    if (cachedBytes + need > capacity) throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
  };
  const getField = async (layer: (typeof descriptors)[number]): Promise<Field> => {
    const present = cache.get(layer.index);
    if (present) { cache.delete(layer.index); cache.set(layer.index, present); return present; }
    check(); options.onPhase?.("bright");
    const { width, height } = layer, scale = layer.geometry.scale;
    // 逐層峰值包含低解析度輸入、所有模糊貼圖、讀回及前置擷取的最小區塊。
    const minimum = Math.max(width * height * 80, width * height * 16 + scale * scale * (80 + layers.length * 4));
    reserve(minimum);
    const edge = Math.floor(Math.min(512, maxTextureSize, Math.sqrt((capacity - cachedBytes - width * height * 16) / (80 + layers.length * 4))) / scale) * scale;
    if (edge < scale) throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
    const bright: FloatImage = { width, height, rgba: new Float32Array(width * height * 4) };
    for (let y = 0; y < source.height; y += edge) {
      for (let x = 0; x < source.width; x += edge) {
        const rect = { x, y, width: Math.min(edge, source.width - x), height: Math.min(edge, source.height - y) };
        const input = await readLayer(rect, layer.index);
        const part = engine.prepareBright(input.image, { ...options, layers: undefined, parameters: layer.parameters, mask: input.mask, workingBudgetBytes: capacity - cachedBytes }, scale);
        for (let row = 0; row < part.height; row++) bright.rgba.set(part.rgba.subarray(row * part.width * 4, (row + 1) * part.width * 4), ((y / scale + row) * width + x / scale) * 4);
      }
      await new Promise<void>(resolve => setTimeout(resolve, 0));
    }
    check(); options.onPhase?.("blur");
    const levels = engine.blurBright(bright, { ...options, layers: undefined, parameters: layer.parameters, pixelScale: 1 / scale, workingBudgetBytes: capacity - cachedBytes });
    const field = { scale, levels, bytes: levels.reduce((sum, level) => sum + level.rgba.byteLength, 0) };
    cachedBytes += field.bytes; cache.set(layer.index, field);
    return field;
  };
  try {
    for (let y = 0; y < source.height; y += bandHeight) {
      check();
      const height = Math.min(bandHeight, source.height - y);
      const total = new Float32Array(source.width * height * 4);
      for (const layer of descriptors) {
        const field = layer.prepared ? await getField(layer) : undefined;
        options.onPhase?.("compose");
        for (let x = 0; x < source.width; x += step) {
          check();
          const output = { x, y, width: Math.min(step, source.width - x), height };
          let light: Float32Array<ArrayBuffer>;
          if (field) {
            reserve(field.bytes + output.width * output.height * 96, layer.index);
            light = engine.samplePrepared(field.levels, field.scale, output, { ...options, parameters: layer.parameters, workingBudgetBytes: capacity - cachedBytes });
          } else {
            const inputRect = inputFor(output, layer.geometry);
            reserve(estimateRenderTileBytes(inputRect.width, inputRect.height, output, [layer.parameters]));
            const input = await readLayer(inputRect, layer.index);
            light = engine.renderGlow(input.image, { ...options, layers: undefined, parameters: layer.parameters, mask: input.mask, workingBudgetBytes: capacity - cachedBytes, outputRect: { x: x - inputRect.x, y: y - inputRect.y, width: output.width, height } });
          }
          for (let row = 0; row < height; row++) for (let col = 0; col < output.width * 4; col++) {
            const target = (row * source.width + x) * 4 + col;
            total[target] = total[target]! + light[row * output.width * 4 + col]!;
          }
        }
      }
      for (let x = 0; x < source.width; x += step) {
        check();
        const output = { x, y, width: Math.min(step, source.width - x), height };
        reserve(output.width * height * 96);
        const original = source.readOriginal ? await source.readOriginal(output) : await source.read(output);
        const light = new Float32Array(output.width * height * 4);
        for (let row = 0; row < height; row++) light.set(total.subarray((row * source.width + x) * 4, (row * source.width + x + output.width) * 4), row * output.width * 4);
        const pixels = engine.finishGlow(original.image, light, { ...options, workingBudgetBytes: capacity - cachedBytes });
        check();
        await sink({ input: output, output }, pixels);
      }
      await new Promise<void>(resolve => setTimeout(resolve, 0));
    }
  } finally { cache.clear(); }
}
