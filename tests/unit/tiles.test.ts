import { describe, expect, it } from "vitest";
import { defaultEffects } from "../../shared/defaults/effects";
import {
  filterSupportPx,
  planTiles,
} from "../../src/engine/tiles/tile-planner";
import { crop, fixture, type FixtureKind } from "../helpers/fixtures";
import { comparePixels, referenceRender } from "../helpers/reference-renderer";

describe("全圖座標分塊與 CPU 數值參考", () => {
  it("跨區塊亮源、漸層與透明邊緣的分塊結果和整張參考逐位元組相同", () => {
    for (const kind of [
      "point",
      "gradient",
      "transparent",
      "boundary",
    ] as FixtureKind[]) {
      const image = fixture(kind);
      const options = {
        parameters: { ...defaultEffects(), threshold: 0.2, radiusPx: 12 },
        workingBudgetBytes: 8_000_000,
      };
      const expected = referenceRender(image, options);
      const actual = new Uint8ClampedArray(expected.length);
      for (const tile of planTiles({
        width: image.width,
        height: image.height,
        radiusPx: 12,
        maxTextureSize: 128,
        workingBudgetBytes: options.workingBudgetBytes,
        preferredTileSize: 23,
      })) {
        expect(tile.input.x % 4).toBe(0);
        expect(tile.input.y % 4).toBe(0);
        const output = referenceRender(crop(image, tile.input), options);
        for (let y = 0; y < tile.output.height; y++) {
          const start =
            ((y + tile.output.y - tile.input.y) * tile.input.width +
              tile.output.x -
              tile.input.x) *
            4;
          actual.set(
            output.subarray(start, start + tile.output.width * 4),
            ((tile.output.y + y) * image.width + tile.output.x) * 4,
          );
        }
      }
      expect(comparePixels(actual, expected)).toEqual({ max: 0, rmse: 0 });
    }
  });
  it("GPU 貼圖上限不等於原圖上限，區塊完整覆蓋奇數尺寸", () => {
    const width = 501,
      height = 333;
    const coverage = new Uint8Array(width * height);
    for (const tile of planTiles({
      width,
      height,
      radiusPx: 24,
      maxTextureSize: 128,
      workingBudgetBytes: 2_000_000,
    })) {
      expect(tile.input.width).toBeLessThanOrEqual(128);
      expect(tile.input.height).toBeLessThanOrEqual(128);
      for (let y = tile.output.y; y < tile.output.y + tile.output.height; y++)
        for (let x = tile.output.x; x < tile.output.x + tile.output.width; x++)
          coverage[y * width + x]!++;
    }
    expect(coverage.every((v) => v === 1)).toBe(true);
  });
  it("重疊區包含最粗層模糊、降採樣與上採樣，而非只取 radiusPx", () => {
    expect(filterSupportPx(24)).toBe(31);
    expect(filterSupportPx(0)).toBe(0);
    expect(filterSupportPx(128)).toBe(135);
  });
  it("拒絕不安全尺寸與無法容納重疊區的資源預算", () => {
    const options = {
      width: 1000,
      height: 1000,
      radiusPx: 128,
      maxTextureSize: 128,
      workingBudgetBytes: 100_000,
    };
    expect(() => [...planTiles(options)]).toThrow("目前可用資源不足");
    expect(() => [
      ...planTiles({ ...options, width: Number.MAX_SAFE_INTEGER }),
    ]).toThrow("影像尺寸");
  });
  it("強度為零維持原圖可見像素，透明 RGB 不成為光源", () => {
    const image = fixture("transparent");
    const output = referenceRender(image, {
      parameters: { ...defaultEffects(), intensity: 0 },
      workingBudgetBytes: 8_000_000,
    });
    for (let i = 0; i < image.rgba.length; i += 4) {
      if (image.rgba[i + 3] === 0)
        expect([...output.subarray(i, i + 4)]).toEqual([0, 0, 0, 0]);
      else
        expect([...output.subarray(i, i + 4)]).toEqual([
          ...image.rgba.subarray(i, i + 4),
        ]);
    }
  });
  it("半徑為零時不因金字塔採樣產生空間擴散", () => {
    const image = fixture("point");
    const output = referenceRender(image, {
      parameters: { ...defaultEffects(), radiusPx: 0 },
      workingBudgetBytes: 8_000_000,
    });
    expect([...output]).toEqual([...image.rgba]);
  });
});
