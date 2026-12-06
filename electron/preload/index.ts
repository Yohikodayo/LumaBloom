import { contextBridge, ipcRenderer } from "electron";
import {
  APP_INFO_CHANNEL,
  type DesktopApi,
} from "../../shared/contracts/desktop-api";
import { parseAppInfoResult } from "../../shared/validation/desktop";
import {
  EDITOR_CHANNELS,
  type OpenedDocument,
  type Preset,
  type ExportStatus,
  type ExportRequest,
} from "../../shared/contracts/editor";
import type { EffectParameters } from "../../shared/contracts/effects";
import { isId, isPreset, record } from "../../shared/validation/editor";
import { parseResult } from "../../shared/validation/results";

const nil = (v: unknown): v is null => v === null;
const idOrNull = (v: unknown): v is string | null => v === null || isId(v);
const opened = (v: unknown): v is OpenedDocument | null =>
  v === null ||
  (record(v) &&
    Object.keys(v).length === 3 &&
    isId(v["id"]) &&
    Number.isSafeInteger(v["encodedBytes"]) &&
    Number(v["encodedBytes"]) > 0 &&
    Number.isSafeInteger(v["resourceBudgetBytes"]) &&
    Number(v["resourceBudgetBytes"]) > 0);
const presets = (v: unknown): v is Preset[] =>
  Array.isArray(v) && v.length <= 1001 && v.every(isPreset);
async function invoke(channel: string, ...args: unknown[]): Promise<unknown> {
  try {
    return await ipcRenderer.invoke(channel, ...args);
  } catch {
    return {
      ok: false,
      error: {
        code: "INTERNAL_ERROR",
        message: "桌面程式尚未載入最新功能，請重新啟動開發程序。",
      },
    };
  }
}

ipcRenderer.on("document:port", (event, value: unknown) => {
  if (record(value) && isId(value["id"]) && event.ports.length === 1)
    window.postMessage({ type: "lumabloom:document", id: value["id"] }, "*", [
      event.ports[0]!,
    ]);
});

const desktop: DesktopApi = Object.freeze({
  async getAppInfo() {
    try {
      const result: unknown = await ipcRenderer.invoke(APP_INFO_CHANNEL);
      return parseAppInfoResult(result);
    } catch {
      return parseAppInfoResult(undefined);
    }
  },
  async openImage() {
    return parseResult(await invoke(EDITOR_CHANNELS.open), opened);
  },
  async requestDocument(id: string) {
    return parseResult(await invoke(EDITOR_CHANNELS.read, id), nil);
  },
  async closeDocument(id: string) {
    return parseResult(await invoke(EDITOR_CHANNELS.close, id), nil);
  },
  async setDirty(dirty: boolean) {
    return parseResult(await invoke(EDITOR_CHANNELS.dirty, dirty), nil);
  },
  async listPresets() {
    return parseResult(await invoke(EDITOR_CHANNELS.listPresets), presets);
  },
  async savePreset(name: string, parameters: EffectParameters) {
    return parseResult(
      await invoke(EDITOR_CHANNELS.savePreset, { name, parameters }),
      nil,
    );
  },
  async deletePreset(id: string) {
    return parseResult(await invoke(EDITOR_CHANNELS.deletePreset, id), nil);
  },
  async startExport(request: ExportRequest) {
    return parseResult(await invoke(EDITOR_CHANNELS.export, request), idOrNull);
  },
  async cancelExport(id: string) {
    return parseResult(await invoke(EDITOR_CHANNELS.cancel, id), nil);
  },
  onExportStatus(callback: (status: ExportStatus) => void) {
    const listener = (
      _event: Electron.IpcRendererEvent,
      value: unknown,
    ): void => {
      if (
        record(value) &&
        isId(value["id"]) &&
        ["running", "completed", "cancelled", "failed"].includes(
          String(value["state"]),
        ) &&
        typeof value["progress"] === "number" &&
        value["progress"] >= 0 &&
        value["progress"] <= 1 &&
        typeof value["message"] === "string" &&
        value["message"].length <= 300
      )
        callback(value as unknown as ExportStatus);
    };
    ipcRenderer.on("export:status", listener);
    return () => {
      ipcRenderer.removeListener("export:status", listener);
    };
  },
  onExportRequested(callback: () => void) {
    const listener = (): void => callback();
    ipcRenderer.on("editor:request-export", listener);
    return () => {
      ipcRenderer.removeListener("editor:request-export", listener);
    };
  },
});

contextBridge.exposeInMainWorld("desktop", desktop);
