import type { AppInfo, DesktopResult } from "../contracts/desktop-api";

/** 只接受無參數呼叫，拒絕額外物件、路徑與二進位資料。 */
export function isAppInfoRequest(args: readonly unknown[]): boolean {
  return args.length === 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isVersion(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d+\.\d+\.\d+(?:[.-][\w.-]+)?$/.test(value) &&
    value.length <= 64
  );
}

/** 驗證 main 回傳值，限制欄位、字串長度與平台代碼。 */
export function isAppInfo(value: unknown): value is AppInfo {
  if (!isRecord(value) || Object.keys(value).length !== 6) return false;
  return (
    value["name"] === "LumaBloom" &&
    isVersion(value["version"]) &&
    isVersion(value["electron"]) &&
    isVersion(value["chrome"]) &&
    ["darwin", "linux", "win32"].includes(String(value["platform"])) &&
    typeof value["architecture"] === "string" &&
    /^(arm64|x64|ia32)$/.test(value["architecture"])
  );
}

/** 在 preload 與 UI 邊界驗證未知回應，不將未知資料直接斷言成契約。 */
export function parseAppInfoResult(value: unknown): DesktopResult<AppInfo> {
  if (isRecord(value) && Object.keys(value).length === 2) {
    if (value["ok"] === true && isAppInfo(value["value"]))
      return { ok: true, value: value["value"] };
    const error = value["error"];
    if (
      value["ok"] === false &&
      isRecord(error) &&
      Object.keys(error).length === 2 &&
      ["INVALID_REQUEST", "UNAUTHORIZED_SENDER", "INTERNAL_ERROR"].includes(
        String(error["code"]),
      )
    ) {
      // 使用固定訊息，避免遠端或主程序的意外例外文字洩漏路徑。
      switch (error["code"]) {
        case "INVALID_REQUEST":
          return {
            ok: false,
            error: { code: "INVALID_REQUEST", message: "桌面請求格式錯誤。" },
          };
        case "UNAUTHORIZED_SENDER":
          return {
            ok: false,
            error: {
              code: "UNAUTHORIZED_SENDER",
              message: "此視窗無權執行桌面操作。",
            },
          };
        case "INTERNAL_ERROR":
          break;
      }
    }
  }
  return {
    ok: false,
    error: { code: "INTERNAL_ERROR", message: "無法取得桌面環境資訊。" },
  };
}
