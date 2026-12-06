import { Injectable, signal } from "@angular/core";
import type {
  AppInfo,
  DesktopResult,
} from "../../../../shared/contracts/desktop-api";
import { parseAppInfoResult } from "../../../../shared/validation/desktop";
import type {
  ExportRequest,
  ExportStatus,
  Preset,
} from "../../../../shared/contracts/editor";
import type { EffectParameters } from "../../../../shared/contracts/effects";
import type { DesktopApi } from "../../../../shared/contracts/desktop-api";

/** UI 只經此服務取得明確桌面能力，不存取 Electron 或 Node.js。 */
@Injectable({ providedIn: "root" })
export class DesktopApiService {
  readonly connected = signal(false);
  get available(): boolean {
    return typeof window.desktop?.openImage === "function";
  }
  private api(): DesktopApi {
    if (!this.available)
      throw new Error("桌面程式已更新，請重新啟動開發程序。");
    return window.desktop!;
  }
  private value<T>(result: DesktopResult<T>): T {
    if (!result.ok) throw new Error(result.error.message);
    return result.value;
  }
  async presets(): Promise<readonly Preset[]> {
    const result = await this.api().listPresets();
    this.connected.set(result.ok || result.error.code !== "INTERNAL_ERROR");
    return this.value(result);
  }
  async savePreset(name: string, parameters: EffectParameters): Promise<void> {
    this.value(await this.api().savePreset(name, parameters));
  }
  async deletePreset(id: string): Promise<void> {
    this.value(await this.api().deletePreset(id));
  }
  async startExport(request: ExportRequest): Promise<string | null> {
    return this.value(await this.api().startExport(request));
  }
  async cancelExport(id: string): Promise<void> {
    this.value(await this.api().cancelExport(id));
  }
  async setDirty(dirty: boolean): Promise<void> {
    if (this.available) this.value(await this.api().setDirty(dirty));
  }
  onStatus(callback: (status: ExportStatus) => void): () => void {
    return this.available ? this.api().onExportStatus(callback) : () => {};
  }
  onExportRequested(callback: () => void): () => void {
    return this.available ? this.api().onExportRequested(callback) : () => {};
  }
  /** 瀏覽器預覽沒有桌面橋接時回傳明確錯誤，不偽造桌面環境。 */
  async getAppInfo(): Promise<DesktopResult<AppInfo>> {
    if (!window.desktop)
      return {
        ok: false,
        error: {
          code: "INTERNAL_ERROR",
          message: "請透過 Electron 啟動桌面應用程式。",
        },
      };
    try {
      return parseAppInfoResult(await window.desktop.getAppInfo());
    } catch {
      return parseAppInfoResult(undefined);
    }
  }
}
