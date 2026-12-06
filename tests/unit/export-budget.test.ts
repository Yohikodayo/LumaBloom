import { describe, expect, it } from "vitest";
import { exportBudgets } from "../../src/engine/jobs/export-budget";
import { exportFailureCode, exportFailureMessage, exportRenderStage } from "../../shared/validation/export-error";
import { EngineError } from "../../src/engine/errors";

// 來源可解碼、但舊固定 1/4 配置會誤拒絕的 61 MP 案例。
describe("完整解析度匯出預算與錯誤", () => {
  it("從剩餘預算分配渲染，允許來源已佔超過四分之三預算的大圖", () => {
    const width = 9504, height = 6336, encoded = 20_000_000, budget = 650_000_000;
    const result = exportBudgets(width, height, encoded, budget, "jpeg");
    expect(result.sourceBytes + budget / 4).toBeGreaterThan(budget);
    expect(result.renderBytes).toBeGreaterThan(10_000_000);
    expect(result.sourceBytes + result.bandBytes + result.encoderBytes + result.renderBytes).toBeLessThanOrEqual(budget);
  });
  it("PNG 與 JPEG 保留各自編碼器需求，不以總預算四分之一當作必要條件", () => {
    const png = exportBudgets(100, 80, 1000, 4_000_000, "png");
    const jpeg = exportBudgets(100, 80, 1000, 4_000_000, "jpeg");
    expect(jpeg.encoderBytes).toBeGreaterThan(png.encoderBytes);
    expect(jpeg.renderBytes).toBeLessThan(png.renderBytes);
    expect(png.renderBytes).toBeGreaterThan(0);
  });
  it("真實不足與非法資源數值仍明確拒絕", () => {
    for (const budget of [1, 0, NaN, Infinity])
      expect(() => exportBudgets(9504, 6336, 20_000_000, budget, "png")).toThrow("資源");
    expect(() => exportBudgets(2, 2, Number.MAX_SAFE_INTEGER, 10_000_000, "png")).toThrow("資源");
  });
  it("傳遞已知引擎及檔案代碼，不回顯原生錯誤的敏感路徑", () => {
    expect(exportFailureCode(new EngineError("RESOURCE_BUDGET_EXCEEDED"))).toBe("RESOURCE_BUDGET_EXCEEDED");
    const fileError = Object.assign(new Error("/private/example/photo.jpg"), { code: "EACCES" });
    expect(exportFailureMessage(fileError, "寫入成品")).toContain("目的地無法寫入");
    expect(exportFailureMessage(fileError, "寫入成品")).not.toContain("/private");
    expect(exportFailureCode(new Error("/private/example/photo.jpg"))).toBe("UNKNOWN");
    expect(exportFailureCode({ code: "/private/example" })).toBe("UNKNOWN");
    expect(exportFailureMessage(new Error("SOURCE_CHANGED"), "來源傳輸")).toContain("重新匯入");
  });
  it("渲染階段只接受固定代碼，不把任意路徑當成錯誤階段", () => {
    expect(exportRenderStage("bright")).toBe("逐塊亮部擷取");
    expect(exportRenderStage("blur")).toBe("低解析度光暈運算");
    expect(exportRenderStage("/private/source.jpg")).toBe("影像解碼或渲染");
  });

});
