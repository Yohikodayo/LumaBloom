import { describe, expect, it, vi } from "vitest";
import { renderStreamedTiles, type StreamingEngine } from "../../src/engine/tiles/streamed-renderer";
import type { FloatImage, PixelImage, RenderOptions } from "../../src/engine/render-engine";
import { defaultEffects, defaultAdvanced } from "../../shared/defaults/effects";
import { crop, fixture } from "../helpers/fixtures";

function setup(width = 129, height = 97) {
  const image = fixture("gradient", width, height);
  const blank = (width: number, height: number): FloatImage => ({ width, height, rgba: new Float32Array(width * height * 4) });
  const engine: StreamingEngine = {
    capabilities: { maxTextureSize: 4096, maxRenderbufferSize: 4096, maxViewportWidth: 4096, maxViewportHeight: 4096 },
    prepareBright: vi.fn((input: PixelImage, _options: RenderOptions, scale: number) => blank(Math.ceil(input.width / scale), Math.ceil(input.height / scale))),
    blurBright: vi.fn((input: FloatImage) => [input, blank(Math.ceil(input.width / 2), Math.ceil(input.height / 2)), blank(Math.ceil(input.width / 4), Math.ceil(input.height / 4)), blank(Math.ceil(input.width / 8), Math.ceil(input.height / 8))]),
    samplePrepared: vi.fn((_levels, _scale, rect) => new Float32Array(rect.width * rect.height * 4)),
    renderGlow: vi.fn(() => { throw new Error("不應使用完整重疊區"); }),
    finishGlow: vi.fn((input: PixelImage) => new Uint8ClampedArray(input.rgba)),
  };
  const source = { width: image.width, height: image.height, read: vi.fn(async rect => ({ image: crop(image, rect) })), readLayer: vi.fn(async (rect, _index: number) => { void _index; return { image: crop(image, rect), mask: new Float32Array(rect.width * rect.height).fill(1) }; }) };
  const parameters = { ...defaultEffects(), radiusPx: 690, advanced: { ...defaultAdvanced(), hazeAmount: 0.4 } };
  return { image, engine, source, options: { parameters, layers: [{ parameters }], workingBudgetBytes: 180_000 } };
}

describe("全圖亮部串流排程與資源界線", () => {
  it("逐層遮罩按全圖網格擷取，輸出完整覆蓋且不重建大半徑重疊區", async () => {
    const { image, engine, source, options } = setup();
    const output = new Uint8ClampedArray(image.rgba.length);
    await renderStreamedTiles(engine, source, options, async (tile, pixels) => {
      expect(pixels.length).toBe(tile.output.width * tile.output.height * 4);
      for (let y = 0; y < tile.output.height; y++) output.set(pixels.subarray(y * tile.output.width * 4, (y + 1) * tile.output.width * 4), ((tile.output.y + y) * image.width + tile.output.x) * 4);
    }, 64, 16);
    expect(output).toEqual(image.rgba);
    expect(engine.renderGlow).not.toHaveBeenCalled();
    expect(engine.blurBright).toHaveBeenCalledOnce();
    for (const [rect, index] of source.readLayer.mock.calls) { expect(rect.x % 8).toBe(0); expect(rect.y % 8).toBe(0); expect(index).toBe(0); }
  });
  it("32 層的場總和超過預算時逐頻帶汰換快取，仍完整匯出且保留逐層索引", async () => {
    const { image, engine, source, options } = setup(129, 13);
    const layers = Array.from({ length: 32 }, (_, index) => ({ parameters: { ...options.parameters, intensity: (index + 1) / 32 } }));
    let pixels = 0;
    await renderStreamedTiles(engine, source, { ...options, layers, workingBudgetBytes: 18_000 }, async (tile, output) => {
      pixels += tile.output.width * tile.output.height;
      expect(output.length).toBe(tile.output.width * tile.output.height * 4);
    }, 64, 16);
    expect(pixels).toBe(image.width * image.height);
    expect(vi.mocked(engine.blurBright).mock.calls.length).toBeGreaterThan(32);
    expect(new Set(source.readLayer.mock.calls.map(call => call[1])).size).toBe(32);
  });
  it("常駐浮點場不能容納時，在讀取來源或配置 GPU 前拒絕", async () => {
    const { engine, source, options } = setup();
    await expect(renderStreamedTiles(engine, source, { ...options, workingBudgetBytes: 1000 }, async () => {})).rejects.toMatchObject({ code: "RESOURCE_BUDGET_EXCEEDED" });
    expect(source.readLayer).not.toHaveBeenCalled();
    expect(engine.prepareBright).not.toHaveBeenCalled();
  });
  it("準備期間可取消，不繼續模糊或輸出成品", async () => {
    const { engine, source, options } = setup();
    const abort = new AbortController();
    const original = source.readLayer.getMockImplementation()!;
    source.readLayer.mockImplementation(async (rect, index) => { abort.abort(); return original(rect, index); });
    const sink = vi.fn();
    await expect(renderStreamedTiles(engine, source, { ...options, signal: abort.signal }, sink)).rejects.toMatchObject({ code: "CANCELLED" });
    expect(engine.blurBright).not.toHaveBeenCalled(); expect(sink).not.toHaveBeenCalled();
  });
});
