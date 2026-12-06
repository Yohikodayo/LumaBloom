import { describe, expect, it, vi } from "vitest";
import { renderTiles } from "../../src/engine/tiles/tile-renderer";
import type { PixelImage, RenderOptions } from "../../src/engine/render-engine";
import { defaultEffects } from "../../shared/defaults/effects";
import { fixture, crop } from "../helpers/fixtures";

function setup() {
  const image = fixture("gradient");
  const render = vi.fn((image: PixelImage, _options: RenderOptions) => {
    return new Uint8ClampedArray((_options.outputRect ? crop(image, _options.outputRect) : image).rgba);
  });
  const engine = {
    capabilities: {
      maxTextureSize: 128,
      maxRenderbufferSize: 128,
      maxViewportWidth: 128,
      maxViewportHeight: 128,
    },
    render,
  };
  const read = vi.fn(
    async (rect: { x: number; y: number; width: number; height: number }) => ({
      image: crop(image, rect),
    }),
  );
  const source = { width: image.width, height: image.height, read };
  const options = {
    parameters: { ...defaultEffects(), radiusPx: 12 },
    workingBudgetBytes: 8_000_000,
  };
  return { image, engine, source, options };
}

describe("逐塊排程（假渲染器，僅驗證排程）", () => {
  it("等待寫入端完成才讀取下一塊，並保持中央有效區域座標", async () => {
    const { image, engine, source, options } = setup();
    let first = true;
    let unblock!: () => void;
    let entered!: () => void;
    const held = new Promise<void>((resolve) => {
      unblock = resolve;
    });
    const firstSink = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const output = new Uint8ClampedArray(image.rgba.length);
    const job = renderTiles(
      engine,
      source,
      options,
      async (tile, pixels) => {
        if (first) {
          first = false;
          entered();
          await held;
        }
        for (let y = 0; y < tile.output.height; y++)
          output.set(
            pixels.subarray(
              y * tile.output.width * 4,
              (y + 1) * tile.output.width * 4,
            ),
            ((tile.output.y + y) * image.width + tile.output.x) * 4,
          );
      },
      23,
    );
    await firstSink;
    expect(source.read).toHaveBeenCalledOnce();
    expect(engine.render).toHaveBeenCalledOnce();
    unblock();
    await job;
    expect([...output]).toEqual([...image.rgba]);
  });
  it("取消後不讀取下一塊，不發出錯誤成功狀態", async () => {
    const { engine, source, options } = setup();
    const controller = new AbortController();
    await expect(
      renderTiles(
        engine,
        source,
        { ...options, signal: controller.signal },
        async () => {
          controller.abort();
        },
        23,
      ),
    ).rejects.toMatchObject({ code: "CANCELLED" });
    expect(source.read).toHaveBeenCalledOnce();
    expect(engine.render).toHaveBeenCalledOnce();
  });
  it("單次工作保留開始時的參數快照", async () => {
    const { engine, source, options } = setup();
    const threshold = options.parameters.threshold;
    const original = source.read.getMockImplementation()!;
    source.read.mockImplementation(async (rect) => {
      options.parameters.threshold = 0;
      return original(rect);
    });
    await renderTiles(engine, source, options, async () => {}, 23);
    expect(
      engine.render.mock.calls.every(
        (call) => call[1].parameters.threshold === threshold,
      ),
    ).toBe(true);
  });
  it("來源尺寸不符或寫入失敗時立即結束工作", async () => {
    const { engine, source, options } = setup();
    source.read.mockResolvedValue({ image: fixture("point", 1, 1) });
    await expect(
      renderTiles(engine, source, options, async () => {}, 23),
    ).rejects.toMatchObject({ code: "INVALID_IMAGE" });
    expect(engine.render).not.toHaveBeenCalled();
    const valid = setup();
    await expect(
      renderTiles(
        valid.engine,
        valid.source,
        valid.options,
        async () => {
          throw new Error("WRITE_FAILED");
        },
        23,
      ),
    ).rejects.toThrow("WRITE_FAILED");
    expect(valid.source.read).toHaveBeenCalledOnce();
  });
});
