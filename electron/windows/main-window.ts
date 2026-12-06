import { BrowserWindow } from "electron";
import { join } from "node:path";
import { APPLICATION_URL, DEVELOPMENT_URL } from "../security/policies";
import { registerHandlers } from "../ipc/register-handlers";
import { registerEditorHandlers } from "../ipc/editor.handlers";
import { DocumentRegistry } from "../services/document-registry";
import { ExportCoordinator } from "../services/export-coordinator";

/** 建立隔離主視窗；拒絕所有新視窗、外部導覽、WebView 與權限要求。 */
export async function createMainWindow(
  development: boolean,
): Promise<BrowserWindow> {
  const window = new BrowserWindow({
    title: "LumaBloom",
    width: 1280,
    height: 840,
    minWidth: 1000,
    minHeight: 680,
    show: false,
    backgroundColor: "#15171c",
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      webviewTag: false,
      allowRunningInsecureContent: false,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.webContents.on("will-redirect", (event) => event.preventDefault());
  window.webContents.on("will-attach-webview", (event) =>
    event.preventDefault(),
  );
  window.webContents.session.setPermissionRequestHandler(
    (_contents, _permission, callback) => callback(false),
  );
  window.webContents.session.setPermissionCheckHandler(() => false);
  window.webContents.session.on("will-download", (event) =>
    event.preventDefault(),
  );
  const unregister = registerHandlers(window, development);
  const documents = new DocumentRegistry();
  const unregisterEditor = registerEditorHandlers(
    window,
    development,
    documents,
    new ExportCoordinator(window, documents),
  );
  window.once("closed", unregister);
  window.once("closed", unregisterEditor);
  window.once("ready-to-show", () => window.show());
  await window.loadURL(development ? DEVELOPMENT_URL : APPLICATION_URL);
  return window;
}
