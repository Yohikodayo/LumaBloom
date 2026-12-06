export type EngineErrorCode =
  | "INVALID_IMAGE"
  | "INVALID_COLOR_PROFILE"
  | "INVALID_EFFECT_PARAMETERS"
  | "INVALID_MASK"
  | "RESOURCE_BUDGET_EXCEEDED"
  | "GPU_UNAVAILABLE"
  | "GPU_CONTEXT_LOST"
  | "GPU_ALLOCATION_FAILED"
  | "SHADER_COMPILE_FAILED"
  | "RENDER_FAILED"
  | "ENCODE_FAILED"
  | "CANCELLED"
  | "ENGINE_DISPOSED"
  | "UNSUPPORTED_COLOR";

/** 可供 UI 映射的引擎錯誤；不攜帶圖片、檔案路徑或原生例外堆疊內容。 */
export class EngineError extends Error {
  constructor(readonly code: EngineErrorCode) {
    const messages: Record<EngineErrorCode, string> = {
      INVALID_IMAGE: "影像尺寸、格式或像素資料無效。",
      INVALID_COLOR_PROFILE: "影像的 ICC 色彩描述檔損壞或不完整。",
      INVALID_EFFECT_PARAMETERS: "光效參數格式或範圍無效。",
      INVALID_MASK: "遮色片尺寸或權重無效。",
      RESOURCE_BUDGET_EXCEEDED: "目前可用資源不足，無法完成此工作。",
      GPU_UNAVAILABLE: "缺少必要的 WebGL 2 浮點渲染能力。",
      GPU_CONTEXT_LOST: "GPU 工作已中斷，請重建預覽。",
      GPU_ALLOCATION_FAILED: "無法配置 GPU 工作緩衝區。",
      SHADER_COMPILE_FAILED: "無法建立光效渲染程式。",
      RENDER_FAILED: "光效處理失敗。",
      CANCELLED: "工作已取消。",
      ENGINE_DISPOSED: "影像引擎已釋放。",
      UNSUPPORTED_COLOR:
        "目前無法確認此影像的色彩，請先轉為 8-bit sRGB JPEG 或 PNG。",
      ENCODE_FAILED: "影像編碼失敗，未產生完整輸出。",
    };
    super(messages[code]);
    this.name = "EngineError";
  }
}
