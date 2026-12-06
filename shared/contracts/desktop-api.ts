/** 僅回傳執行環境版本，不包含本機路徑或任意 IPC 能力。 */
export interface AppInfo {
  readonly name: "LumaBloom";
  readonly version: string;
  readonly electron: string;
  readonly chrome: string;
  readonly platform: "darwin" | "linux" | "win32";
  readonly architecture: string;
}

/** 可跨程序傳送的基礎錯誤，不攜帶例外堆疊或個人路徑。 */
export interface DesktopError {
  readonly code:
    | "INVALID_REQUEST"
    | "UNAUTHORIZED_SENDER"
    | "INTERNAL_ERROR"
    | "RESOURCE_BUDGET_EXCEEDED"
    | "FILE_ERROR"
    | "BUSY";
  readonly message: string;
}

/** 所有桌面呼叫以明確的成功／失敗結果回傳。 */
export type DesktopResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: DesktopError };

/** 明確限定文件、預設集及匯出操作；大量資料另經工作專屬 MessagePort 傳遞。 */
export interface DesktopApi {
  getAppInfo(): Promise<DesktopResult<AppInfo>>;
  openImage(): Promise<DesktopResult<import("./editor").OpenedDocument | null>>;
  requestDocument(id: string): Promise<DesktopResult<null>>;
  closeDocument(id: string): Promise<DesktopResult<null>>;
  setDirty(dirty: boolean): Promise<DesktopResult<null>>;
  listPresets(): Promise<DesktopResult<readonly import("./editor").Preset[]>>;
  savePreset(
    name: string,
    parameters: import("./effects").EffectParameters,
  ): Promise<DesktopResult<null>>;
  deletePreset(id: string): Promise<DesktopResult<null>>;
  startExport(
    request: import("./editor").ExportRequest,
  ): Promise<DesktopResult<string | null>>;
  cancelExport(id: string): Promise<DesktopResult<null>>;
  onExportStatus(
    callback: (status: import("./editor").ExportStatus) => void,
  ): () => void;
  onExportRequested(callback: () => void): () => void;
}

export const APP_INFO_CHANNEL = "app:get-info";
