import { record } from "./editor";

// 僅傳遞固定錯誤代碼，不傳送原生例外、堆疊、來源圖片或本機路徑。
const codes = new Set([
  "INVALID_IMAGE", "INVALID_COLOR_PROFILE", "UNSUPPORTED_COLOR", "INVALID_MASK",
  "INVALID_EFFECT_PARAMETERS", "RESOURCE_BUDGET_EXCEEDED", "GPU_UNAVAILABLE",
  "GPU_CONTEXT_LOST", "GPU_ALLOCATION_FAILED", "SHADER_COMPILE_FAILED",
  "RENDER_FAILED", "ENCODE_FAILED", "ENCODER_FAILED", "ENCODER_TIMEOUT",
  "ENCODER_EXITED", "RENDERER_EXITED", "INVALID_ENCODER_MESSAGE", "INVALID_ROW",
  "INVALID_ACK", "SOURCE_CHANGED", "STREAM_TIMEOUT", "INVALID_STREAM_MESSAGE",
  "EXPORT_TIMEOUT", "CANCELLED", "WRITE_BUSY", "WRITE_FAILED", "EACCES",
  "EPERM", "ENOSPC", "EROFS", "ENOENT", "EISDIR", "EEXIST",
]);

/** 跨程序錯誤只接受已知代碼；未知錯誤不回顯可能含路徑的 message。 */
export function exportFailureCode(error: unknown): string {
  const code = typeof error === "string" ? error : record(error) && typeof error["code"] === "string"
    ? error["code"] : error instanceof Error ? error.message : "";
  return codes.has(code) ? code : "UNKNOWN";
}

/** 將經過白名單處理的錯誤轉為可操作訊息，既有成品仍由原子寫入保護。 */
export function exportFailureMessage(error: unknown, stage: string): string {
  const code = exportFailureCode(error);
  const detail = code === "RESOURCE_BUDGET_EXCEEDED" ? "本次影像與光效範圍超過安全資源預算。"
    : code === "SOURCE_CHANGED" ? "來源檔案已變更，請重新匯入。"
    : ["EACCES", "EPERM", "EROFS"].includes(code) ? "目的地無法寫入，請改選可寫入的資料夾。"
    : code === "ENOSPC" ? "目的地儲存空間不足。"
    : code === "ENOENT" ? "所需檔案或目的地資料夾不存在。"
    : ["GPU_UNAVAILABLE", "GPU_CONTEXT_LOST", "GPU_ALLOCATION_FAILED"].includes(code) ? "GPU 無法完成匯出，請重建預覽或重新啟動程式。"
    : code === "INVALID_COLOR_PROFILE" ? "來源 ICC 描述檔損壞或不完整。"
    : code === "UNSUPPORTED_COLOR" ? "來源色彩格式不受支援。"
    : "請重新啟動開發程序後重試。";
  return `匯出失敗：${stage}（${code}）。${detail}既有成品未被替換。`;
}

/** 匯出 renderer 只能回傳固定階段，禁止把任意字串／路徑納入 UI 錯誤。 */
export function exportRenderStage(value: unknown): string {
  switch (value) {
    case "decode": return "來源解碼";
    case "budget": return "匯出預算分配";
    case "plan": return "分塊規劃";
    case "bright": return "逐塊亮部擷取";
    case "blur": return "低解析度光暈運算";
    case "compose": return "完整解析度合成";
    default: return "影像解碼或渲染";
  }
}
