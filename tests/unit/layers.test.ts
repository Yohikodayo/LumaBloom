import { describe, expect, it } from "vitest";
import { createGlowLayer, appendGlowLayer, removeGlowLayer } from "../../src/app/features/editor/state/layers";
import { HistoryStore } from "../../src/app/features/editor/state/history.store";
import { isGlowLayers, snapshotGlowLayers, isExportRequest } from "../../shared/validation/editor";
import { defaultEffects } from "../../shared/defaults/effects";
import { planTiles, estimateTileBytes, estimateRenderTileBytes } from "../../src/engine/tiles/tile-planner";
import { bloomGeometry } from "../../src/engine/tiles/bloom-geometry";
import { defaultAdvanced } from "../../shared/defaults/effects";
import { randomUUID } from "node:crypto";

describe("光效圖層集合、歷史與 IPC", () => {
  it("新增層使用獨立參數、遮罩與 ID，移除選取層後選取相鄰層", () => {
    const first = createGlowLayer(200, 150, "光效 1");
    const initial = { layers: [first], activeLayerId: first.id };
    const second = createGlowLayer(200, 150, "光效 2");
    const added = appendGlowLayer(initial, second);
    expect(added.activeLayerId).toBe(second.id);
    expect(first.id).not.toBe(second.id);
    expect(added.layers[0]!.mask).not.toBe(added.layers[1]!.mask);
    expect(added.layers[0]!.parameters).not.toBe(added.layers[1]!.parameters);
    expect(removeGlowLayer(added)).toEqual(initial);
    expect(() => removeGlowLayer(initial)).toThrow("至少保留");
  });
  it("新增、修改及移除整份圖層狀態可復原重做，遮罩副本不共用", () => {
    const first = createGlowLayer(200, 150, "光效 1"), second = createGlowLayer(200, 150, "光效 2");
    const initial = { layers: snapshotGlowLayers([first]), activeLayerId: first.id };
    const history = new HistoryStore<typeof initial>(1_000_000);
    history.push(initial);
    const added = appendGlowLayer(initial, second);
    expect(history.undo(added)).toEqual(initial);
    expect(history.redo(initial)).toEqual(added);
    const raw = { ...first, parameters: { ...defaultEffects(), intensity: 2 }, mask: { ...first.mask, strokes: [] } };
    const saved = snapshotGlowLayers([raw]);
    raw.parameters.intensity = 4;
    expect(saved[0]!.parameters.intensity).toBe(2);
  });
  it("拒絕重複 ID、尺寸不一致、過量圖層與額外路徑；允許全部停用", () => {
    const first = createGlowLayer(200, 150, "光效 1");
    expect(isGlowLayers([{ ...first, enabled: false }])).toBe(true);
    expect(isGlowLayers([first, first])).toBe(false);
    expect(isGlowLayers([first, createGlowLayer(201, 150, "光效 2")])).toBe(false);
    expect(isGlowLayers(Array.from({ length: 33 }, (_, i) => createGlowLayer(200, 150, `光效 ${i}`)))).toBe(false);
    expect(isGlowLayers([{ ...first, path: "/private" }])).toBe(false);
    expect(isGlowLayers([{ ...first, enabled: "yes" }])).toBe(false);
  });
  it("新匯出契約攜帶全部圖層，舊單層契約仍可用", () => {
    const layer = createGlowLayer(200, 150, "光效 1");
    const request = { documentId: randomUUID(), parameters: layer.parameters, mask: layer.mask, format: "png", quality: 100, preserveAlpha: true, background: [0, 0, 0] };
    expect(isExportRequest(request)).toBe(true);
    expect(isExportRequest({ ...request, layers: [layer] })).toBe(true);
    expect(isExportRequest({ ...request, layers: [{ ...layer, mask: { ...layer.mask, width: 199 } }] })).toBe(false);
  });
  it("分塊涵蓋所有啟用層的最大支援範圍與最粗格線，資源估算包含圖層遮罩", () => {
    const layers = [defaultEffects(), { ...defaultEffects(), radiusPx: 160, advanced: { ...defaultAdvanced(), hazeAmount: 0.7, dispersionAmount: 0.4 } }];
    const geometry = layers.map(p => bloomGeometry(p.radiusPx, 1, p.advanced));
    const grid = Math.max(...geometry.map(g => g.grid)), support = Math.max(...geometry.map(g => g.support));
    const tiles = [...planTiles({ width: 1001, height: 777, radiusPx: 24, layers, workingBudgetBytes: 1_000_000_000, maxTextureSize: 8192, preferredTileSize: 199 })];
    for (const tile of tiles) {
      expect(tile.input.x % grid).toBe(0);
      expect(tile.input.x).toBeLessThanOrEqual(Math.max(0, tile.output.x - support));
    }
    expect(estimateTileBytes(100, 100, 2)).toBeGreaterThan(estimateTileBytes(100, 100));
    expect(() => estimateTileBytes(100, 100, 33)).toThrow();
  });
  it("690 px 霧化圖層在有限預算下以有效中心讀回，不再為整個重疊區配置多層成品", () => {
    const parameters = { ...defaultEffects(), radiusPx: 690, advanced: { ...defaultAdvanced(), hazeAmount: 0.4 } };
    const budget = 450_000_000;
    const options = { width: 3453, height: 3456, radiusPx: 690, layers: [parameters], workingBudgetBytes: budget, maxTextureSize: 16384, preferredTileHeight: 128 };
    const tiles = [...planTiles(options)];
    expect(tiles.length).toBeGreaterThan(1);
    expect(tiles.reduce((sum, tile) => sum + tile.output.width * tile.output.height, 0)).toBe(options.width * options.height);
    for (const tile of tiles) expect(estimateRenderTileBytes(tile.input.width, tile.input.height, tile.output, options.layers)).toBeLessThanOrEqual(budget);
    const support = bloomGeometry(690, 1, parameters.advanced).support;
    expect(Math.sqrt(budget / 132)).toBeLessThan(2 * support);
  });
  it("長寬差異大的照片按實際矩形規劃，不以正方形邊長誤拒絕", () => {
    const parameters = { ...defaultEffects(), radiusPx: 160 };
    const tiles = [...planTiles({ width: 4000, height: 129, radiusPx: 160, layers: [parameters], workingBudgetBytes: 8_000_000, maxTextureSize: 4096, preferredTileHeight: 32 })];
    expect(tiles.reduce((sum, tile) => sum + tile.output.width * tile.output.height, 0)).toBe(4000 * 129);
  });

});
