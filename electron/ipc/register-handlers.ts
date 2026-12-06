import { app, ipcMain, type BrowserWindow } from "electron";
import {
  APP_INFO_CHANNEL,
  type AppInfo,
  type DesktopResult,
} from "../../shared/contracts/desktop-api";
import { isAppInfoRequest } from "../../shared/validation/desktop";
import { isTrustedPage } from "../security/policies";

/** 綁定單一主視窗；先驗證來源與 frame，再檢查外部參數。 */
export function registerHandlers(
  window: BrowserWindow,
  development: boolean,
): () => void {
  ipcMain.handle(
    APP_INFO_CHANNEL,
    (event, ...args: unknown[]): DesktopResult<AppInfo> => {
      if (
        window.isDestroyed() ||
        event.sender !== window.webContents ||
        event.senderFrame !== window.webContents.mainFrame ||
        !event.senderFrame ||
        !isTrustedPage(event.senderFrame.url, development)
      ) {
        return {
          ok: false,
          error: {
            code: "UNAUTHORIZED_SENDER",
            message: "此視窗無權執行桌面操作。",
          },
        };
      }
      if (!isAppInfoRequest(args)) {
        return {
          ok: false,
          error: { code: "INVALID_REQUEST", message: "桌面請求格式錯誤。" },
        };
      }
      const platform = process.platform;
      if (
        platform !== "darwin" &&
        platform !== "linux" &&
        platform !== "win32"
      ) {
        return {
          ok: false,
          error: { code: "INTERNAL_ERROR", message: "不支援此桌面平台。" },
        };
      }
      return {
        ok: true,
        value: {
          name: "LumaBloom",
          version: app.getVersion(),
          electron: process.versions.electron,
          chrome: process.versions.chrome,
          platform,
          architecture: process.arch,
        },
      };
    },
  );
  return () => ipcMain.removeHandler(APP_INFO_CHANNEL);
}
