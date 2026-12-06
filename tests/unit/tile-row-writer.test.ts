import { describe, expect, it } from "vitest";
import { TileRowWriter } from "../../src/engine/encoding/tile-row-writer";
import { crop, fixture } from "../helpers/fixtures";

describe("分塊光效至編碼列資料", () => {
  it("不等寬末塊與不等高末頻帶保持正確列長、順序、資料與背壓", async () => {
    const image = fixture("gradient", 17, 11), rows: Uint8Array[] = [];
    const writer = new TileRowWriter(17, 11, async (row, sequence) => { expect(sequence).toBe(rows.length); expect(row.length).toBe(68); rows.push(row); });
    for (let y = 0; y < 11; y += 4) for (let x = 0; x < 17; x += 6) {
      const rect = { x, y, width: Math.min(6, 17 - x), height: Math.min(4, 11 - y) };
      await writer.write({ input: rect, output: rect }, new Uint8ClampedArray(crop(image, rect).rgba));
    }
    writer.finish();
    expect(rows.flatMap(row => [...row])).toEqual([...image.rgba]);
  });
  it("缺塊、錯誤長度、越界與未完成輸出不能被當成完整影像", async () => {
    const writer = new TileRowWriter(17, 11, async () => {});
    expect(() => writer.finish()).toThrow();
    const rect = { x: 1, y: 0, width: 6, height: 4 };
    await expect(writer.write({ input: rect, output: rect }, new Uint8ClampedArray(96))).rejects.toMatchObject({ code: "INVALID_IMAGE" });
    await expect(writer.write({ input: rect, output: { ...rect, x: 0 } }, new Uint8ClampedArray(95))).rejects.toMatchObject({ code: "INVALID_IMAGE" });
  });
});
