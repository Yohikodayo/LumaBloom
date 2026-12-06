import type { DesktopResult } from "../contracts/desktop-api";
import { record } from "./editor";

/** 在 preload 邊界驗證具體成功資料，錯誤訊息僅接受有界的固定主程序回應。 */
export function parseResult<T>(
  value: unknown,
  valid: (value: unknown) => value is T,
): DesktopResult<T> {
  if (record(value) && Object.keys(value).length === 2) {
    if (value["ok"] === true && valid(value["value"]))
      return { ok: true, value: value["value"] };
    const error = value["error"];
    if (
      value["ok"] === false &&
      record(error) &&
      typeof error["message"] === "string" &&
      error["message"].length <= 300
    ) {
      const code = error["code"];
      if (
        code === "INVALID_REQUEST" ||
        code === "UNAUTHORIZED_SENDER" ||
        code === "INTERNAL_ERROR" ||
        code === "RESOURCE_BUDGET_EXCEEDED" ||
        code === "FILE_ERROR" ||
        code === "BUSY"
      )
        return { ok: false, error: { code, message: error["message"] } };
    }
  }
  return {
    ok: false,
    error: { code: "INTERNAL_ERROR", message: "桌面回應格式無效。" },
  };
}
