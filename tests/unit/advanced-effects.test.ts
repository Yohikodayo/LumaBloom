import { describe, expect, it } from "vitest";
import { defaultEffects, defaultAdvanced } from "../../shared/defaults/effects";
import { snapshotEffects, isEffectParameters } from "../../shared/validation/effects";
import { bloomGeometry } from "../../src/engine/tiles/bloom-geometry";
import { planTiles } from "../../src/engine/tiles/tile-planner";
import { sampleSourceColor } from "../../src/engine/decode/sample-color";
import { PresetService } from "../../electron/services/preset.service";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("進階光效的參數、格線與預設相容", () => {
  it("舊七欄參數不被升版改壞，新進階區塊為不可變快照", () => {
    expect(Object.keys(snapshotEffects(defaultEffects()))).toHaveLength(7);
    const advanced = { ...defaultAdvanced(), mode: "streak" as const, hazeAmount: 0.3, rotationDeg: 35 };
    const result = snapshotEffects({ ...defaultEffects(), radiusPx: 690, advanced });
    advanced.hazeAmount = 1;
    expect(result.advanced!.hazeAmount).toBe(0.3);
    expect(Object.isFrozen(result.advanced)).toBe(true);
    const reordered = Object.fromEntries(Object.entries({ ...defaultEffects(), advanced: defaultAdvanced() }).reverse());
    expect(JSON.stringify(snapshotEffects(reordered))).toBe(JSON.stringify(snapshotEffects({ ...defaultEffects(), advanced: defaultAdvanced() })));
  });
  it("拒絕未知模式、非有限值、越界及額外欄位", () => {
    for (const patch of [{ mode: "other" }, { hazeAmount: 1.1 }, { dispersionAmount: -1 }, { rotationDeg: Infinity }, { rotationDeg: 181 }, { streakDetail: NaN }, { path: "/private" }])
      expect(isEffectParameters({ ...defaultEffects(), advanced: { ...defaultAdvanced(), ...patch } })).toBe(false);
    expect(isEffectParameters({ ...defaultEffects(), radiusPx: 8193 })).toBe(false);
  });
  it("大半徑及色散不截斷 Gaussian 核，預覽／完整圖維持相同物理尺度", () => {
    for (const radius of [0, 24, 128, 129, 690, 1600, 8192])
      for (const dispersionAmount of [0, 0.5, 1]) {
        const a = { ...defaultAdvanced(), dispersionAmount };
        const full = bloomGeometry(radius, 1, a);
        expect(Math.ceil(full.radius * (1 + 0.35 * dispersionAmount))).toBeLessThanOrEqual(32);
        expect(full.scale).toBeGreaterThanOrEqual(1);
        if (radius >= 690) {
          const half = bloomGeometry(radius, 0.5, a);
          expect(half.scale * 2).toBe(full.scale);
          expect(half.radius).toBe(full.radius);
        }
      }
  });
  it("霧化擴大支援範圍，區塊以最粗層原圖格線對齊", () => {
    const advanced = { ...defaultAdvanced(), mode: "streak" as const, rotationDeg: 35, hazeAmount: 0.8, dispersionAmount: 0.7 };
    const g = bloomGeometry(48, 1, advanced);
    expect(g.support).toBeGreaterThan(bloomGeometry(48).support);
    const tiles = [...planTiles({ width: 521, height: 389, radiusPx: 48, advanced, maxTextureSize: 4096, workingBudgetBytes: 128_000_000, preferredTileSize: 97 })];
    expect(tiles.length).toBeGreaterThan(1);
    for (const tile of tiles) {
      expect(tile.input.x % g.grid).toBe(0); expect(tile.input.y % g.grid).toBe(0);
      if (tile.input.x + tile.input.width !== 521) expect((tile.input.x + tile.input.width) % g.grid).toBe(0);
      expect(tile.input.x).toBeLessThanOrEqual(Math.max(0, tile.output.x - g.support));
    }
  });
  it("新舊預設可共存，進階設定跨實例持久化且內建預設均合法", async () => {
    const root = await mkdtemp(join(tmpdir(), "lumabloom-advanced-"));
    try {
      const service = new PresetService(root);
      await service.save("舊格式", defaultEffects());
      const parameters = { ...defaultEffects(), radiusPx: 690, advanced: { ...defaultAdvanced(), mode: "streak" as const, hazeAmount: 0.5, dispersionAmount: 0.8, rotationDeg: -30 } };
      await service.save("新光效", parameters);
      const values = await new PresetService(root).list();
      expect(values.filter(p => p.builtin)).toHaveLength(3);
      expect(values.every(p => isEffectParameters(p.parameters))).toBe(true);
      expect(values.find(p => p.name === "新光效")!.parameters).toEqual(parameters);
      expect(values.find(p => p.name === "舊格式")!.parameters.advanced).toBeUndefined();
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});

describe("取色只讀取原圖座標", () => {
  it("在原圖座標讀一個 sRGB 像素，不讀取效果、縮圖或疊色", async () => {
    let rect: unknown;
    const source = { width: 6000, height: 4000, read: async (value: unknown) => { rect = value; return { image: { width: 1, height: 1, rgba: new Uint8Array([31, 128, 250, 255]) } }; } };
    expect(await sampleSourceColor(source, { x: 5234.9, y: 3145.1 })).toBe("#1f80fa");
    expect(rect).toEqual({ x: 5234, y: 3145, width: 1, height: 1 });
  });
  it("透明像素不產生隱藏色彩，越界及非有限座標拒絕", async () => {
    const source = { width: 10, height: 10, read: async () => ({ image: { width: 1, height: 1, rgba: new Uint8Array([255, 0, 0, 0]) } }) };
    expect(await sampleSourceColor(source, { x: 1, y: 1 })).toBeNull();
    for (const point of [{ x: -1, y: 1 }, { x: 10, y: 1 }, { x: NaN, y: 1 }]) await expect(sampleSourceColor(source, point)).rejects.toMatchObject({ code: "INVALID_IMAGE" });
  });
});
