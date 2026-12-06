import { describe, expect, it } from "vitest";
import { defaultEffects } from "../../shared/defaults/effects";
import {
  isExportRequest,
  isMask,
  isName,
} from "../../shared/validation/editor";
import type { MaskDocument } from "../../shared/contracts/editor";
import { rasterizeMask } from "../../src/engine/mask/mask-rasterizer";
import { HistoryStore } from "../../src/app/features/editor/state/history.store";

const mask: MaskDocument = {
  schemaVersion: 1,
  width: 67,
  height: 49,
  strokes: [],
};
describe("遮色片、歷史與匯出契約", () => {
  it("全圖初始允許發光，擦除、硬邊與恢復採原圖座標", () => {
    const rect = { x: 0, y: 0, width: 67, height: 49 };
    expect(rasterizeMask(mask, rect).every((v) => v === 1)).toBe(true);
    const erased: MaskDocument = {
      ...mask,
      strokes: [
        {
          tool: "erase",
          radiusPx: 8,
          hardness: 1,
          points: [{ x: 30.5, y: 24.5 }],
        },
      ],
    };
    const values = rasterizeMask(erased, rect);
    expect(values[24 * 67 + 30]).toBe(0);
    expect(values[0]).toBe(1);
    const restored = {
      ...erased,
      strokes: [
        ...erased.strokes,
        {
          tool: "paint" as const,
          radiusPx: 4,
          hardness: 1,
          points: [{ x: 30.5, y: 24.5 }],
        },
      ],
    };
    expect(rasterizeMask(restored, rect)[24 * 67 + 30]).toBe(1);
  });
  it("柔邊筆畫跨區塊與整張像素化完全一致", () => {
    const painted: MaskDocument = {
      ...mask,
      strokes: [
        {
          tool: "erase",
          radiusPx: 7,
          hardness: 0.3,
          points: [
            { x: 4, y: 5 },
            { x: 64, y: 46 },
          ],
        },
      ],
    };
    const full = rasterizeMask(painted, { x: 0, y: 0, width: 67, height: 49 });
    const tile = rasterizeMask(painted, {
      x: 23,
      y: 11,
      width: 21,
      height: 27,
    });
    for (let y = 0; y < 27; y++)
      for (let x = 0; x < 21; x++)
        expect(tile[y * 21 + x]).toBe(full[(y + 11) * 67 + x + 23]);
  });
  it("拒絕未知工具、過量點、越界座標、無效半徑與額外路徑", () => {
    expect(isMask({ ...mask, sourcePath: "/private" })).toBe(false);
    for (const stroke of [
      { tool: "other", radiusPx: 5, hardness: 1, points: [{ x: 2, y: 2 }] },
      { tool: "erase", radiusPx: 0, hardness: 1, points: [{ x: 2, y: 2 }] },
      { tool: "erase", radiusPx: 5, hardness: 1, points: [{ x: 200, y: 2 }] },
      {
        tool: "erase",
        radiusPx: 5,
        hardness: 1,
        points: Array.from({ length: 100001 }, () => ({ x: 1, y: 1 })),
      },
    ])
      expect(isMask({ ...mask, strokes: [stroke] })).toBe(false);
  });
  it("復原、重做及新分支不共享可變狀態", () => {
    const history = new HistoryStore<{ value: number }>(1000);
    const first = { value: 1 };
    history.push(first);
    first.value = 99;
    expect(history.undo({ value: 2 })).toEqual({ value: 1 });
    expect(history.canRedo).toBe(true);
    expect(history.redo({ value: 1 })).toEqual({ value: 2 });
    history.undo({ value: 2 });
    history.push({ value: 3 });
    expect(history.canRedo).toBe(false);
  });
  it("歷史預算會淘汰舊紀錄並拒絕單次超量快照", () => {
    const history = new HistoryStore<string>(12);
    history.push("1111");
    history.push("2222");
    history.push("3333");
    expect(history.undo("4444")).toBe("3333");
    expect(() => history.push("x".repeat(100))).toThrow("記憶體");
    expect(() => history.undo("x".repeat(100))).toThrow("記憶體");
  });
  it("匯出只接受既定格式、品質與有界資料，不接受路徑", () => {
    const request = {
      documentId: "00000000-0000-4000-8000-000000000000",
      parameters: defaultEffects(),
      mask,
      format: "jpeg",
      quality: 75,
      preserveAlpha: false,
      background: [0, 0, 0],
    };
    expect(isExportRequest(request)).toBe(true);
    for (const value of [
      { ...request, path: "/tmp/out.jpg" },
      { ...request, quality: "75" },
      { ...request, quality: 99 },
      { ...request, format: "tiff" },
      { ...request, background: [NaN, 0, 0] },
      { ...request, documentId: "../image" },
    ])
      expect(isExportRequest(value)).toBe(false);
    expect(isName("")).toBe(false);
    expect(isName("a\nname")).toBe(false);
  });
});
