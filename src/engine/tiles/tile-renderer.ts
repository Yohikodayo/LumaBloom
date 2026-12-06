import { renderStreamedTiles, type StreamingEngine } from "./streamed-renderer";
import { EngineError } from "../errors";
import type { PixelImage, RenderEngine, RenderOptions } from "../render-engine";
import { planTiles, type PixelRect, type RenderTile } from "./tile-planner";
import { snapshotEffects } from "../../../shared/validation/effects";

/** 依原圖座標讀取區塊；解碼器可替換資料來源，不要求把全圖上傳成單張 GPU 貼圖。 */
export interface TileSource {
  readonly width: number;
  readonly height: number;
  /** 原圖讀取不建立無關遮罩，供串流合成使用。 */
  readOriginal?: (rect: PixelRect) => ReturnType<TileSource["read"]>;
  /** 可選逐層讀取，避免建立其他圖層不需要的遮罩。 */
  readLayer?: (rect: PixelRect, layerIndex: number) => ReturnType<TileSource["read"]>;
  read(
    rect: PixelRect,
  ): Promise<{
    readonly image: PixelImage;
    readonly mask?: Float32Array<ArrayBuffer>;
    readonly layerMasks?: readonly Float32Array<ArrayBuffer>[];
  }>;
}

/** 按中央有效區域逐塊輸出；sink 的 Promise 作為背壓，完成前不處理下一塊。 */
export async function renderTiles(
  engine: Pick<RenderEngine, "capabilities" | "render"> & Partial<StreamingEngine>,
  source: TileSource,
  options: RenderOptions,
  sink: (tile: RenderTile, pixels: Uint8ClampedArray) => Promise<void>,
  preferredTileSize?: number,
  preferredTileHeight?: number,
): Promise<void> {
  let parameters;
  try {
    parameters = snapshotEffects(options.parameters);
  } catch {
    throw new EngineError("INVALID_EFFECT_PARAMETERS");
  }
  if ((options.pixelScale ?? 1) !== 1)
    throw new EngineError("INVALID_EFFECT_PARAMETERS");
  if (options.mask || options.layers?.some(layer => layer.mask)) throw new EngineError("INVALID_MASK");
  const snapshot = {
    ...options,
    parameters,
    layers: options.layers?.map(layer => ({ parameters: snapshotEffects(layer.parameters) })),
    background: options.background
      ? ([...options.background] as const)
      : undefined,
  };
  options.onPhase?.("plan");
  const plan = {
    width: source.width,
    height: source.height,
    radiusPx: parameters.radiusPx,
    advanced: parameters.advanced,
    layers: snapshot.layers?.map(layer => layer.parameters),
    maxTextureSize: Math.min(
      engine.capabilities.maxTextureSize,
      engine.capabilities.maxViewportWidth,
      engine.capabilities.maxViewportHeight,
    ),
    workingBudgetBytes: options.workingBudgetBytes,
    preferredTileSize,
    preferredTileHeight,
  };
  try { planTiles(plan).next(); }
  catch (error) {
    if (error instanceof EngineError && error.code === "RESOURCE_BUDGET_EXCEEDED" && engine.prepareBright && engine.blurBright && engine.samplePrepared && engine.renderGlow && engine.finishGlow) {
      return renderStreamedTiles(engine as StreamingEngine, source, snapshot, sink, preferredTileSize, preferredTileHeight);
    }
    throw error;
  }
  for (const tile of planTiles(plan)) {
    if (options.signal?.aborted) throw new EngineError("CANCELLED");
    const region = await source.read(tile.input);
    if (snapshot.layers && (region.mask || (region.layerMasks && region.layerMasks.length !== snapshot.layers.length)))
      throw new EngineError("INVALID_MASK");
    if (options.signal?.aborted) throw new EngineError("CANCELLED");
    if (
      region.image.width !== tile.input.width ||
      region.image.height !== tile.input.height
    )
      throw new EngineError("INVALID_IMAGE");
    const rendered = engine.render(region.image, {
      ...snapshot,
      mask: region.mask,
      outputRect: { x: tile.output.x - tile.input.x, y: tile.output.y - tile.input.y, width: tile.output.width, height: tile.output.height },
      ...(snapshot.layers ? { layers: snapshot.layers.map((layer, i) => ({ parameters: layer.parameters, mask: region.layerMasks?.[i] })) } : {}),
    });
    if (rendered.length !== tile.output.width * tile.output.height * 4) throw new EngineError("INVALID_IMAGE");
    const output = rendered;
    if (options.signal?.aborted) throw new EngineError("CANCELLED");
    await sink(tile, output);
    // 讓出事件迴圈以處理取消；不讓完整輸出工作佔住 UI 事件迴圈。
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}
