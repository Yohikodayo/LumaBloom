import { app, BrowserWindow, Menu, protocol } from "electron";
import { join } from "node:path";
import { registerAppProtocol } from "./security/app-protocol";
import { createMainWindow } from "./windows/main-window";

protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

const development = !app.isPackaged && process.argv.includes("--development");
const smokeTest = !app.isPackaged && process.argv.includes("--smoke-test");
// 採用 Electron 的標準啟動旗標隔離測試／開發設定，不暴露 renderer 路徑操作。
const userDataDirectory=app.commandLine.getSwitchValue('user-data-dir');
if(userDataDirectory)app.setPath('userData',userDataDirectory);
app.setName("LumaBloom");

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window) {
      if (window.isMinimized()) window.restore();
      window.focus();
    }
  });
  app
    .whenReady()
    .then(async () => {
      registerAppProtocol(join(app.getAppPath(), "dist/renderer"));
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([
          { role: "appMenu" },
          { role: "editMenu" },
          {
            label: "視窗",
            submenu: [
              { role: "minimize" },
              { role: "zoom" },
              { role: "close" },
            ],
          },
        ]),
      );
      const window = await createMainWindow(development);
      if (smokeTest) {
        // 僅測試啟動入口使用，不向 renderer 暴露腳本執行 API。
        const result: unknown = await window.webContents
          .executeJavaScript(`(async () => {
        await new Promise((resolve) => { const check = () => document.querySelector('[data-ready="true"]') ? resolve() : setTimeout(check, 50); check(); });
        const info = await window.desktop.getAppInfo();
        return { title: document.title, node: typeof window.require, process: typeof window.process,
          apiKeys: Object.keys(window.desktop), info, ready: !!document.querySelector('[data-ready="true"]'),
          gpu: document.querySelector('[data-gpu-state]')?.getAttribute('data-gpu-state') };
      })()`);
        console.log("LUMABLOOM_SMOKE:" + JSON.stringify(result));
        app.exit(0);
      }
      app.on("activate", () => {
        if (BrowserWindow.getAllWindows().length === 0)
          void createMainWindow(development).catch(failStartup);
      });
    })
    .catch(failStartup);
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin" || smokeTest) app.quit();
});

function failStartup(): void {
  console.error("APP_START_FAILED: 無法啟動桌面視窗。");
  app.exit(1);
}
