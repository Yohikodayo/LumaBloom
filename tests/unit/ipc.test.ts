import { afterEach, describe, expect, it, vi } from "vitest";
import type { BrowserWindow, IpcMainInvokeEvent } from "electron";
import type {
  AppInfo,
  DesktopResult,
} from "../../shared/contracts/desktop-api";
import { APP_INFO_CHANNEL } from "../../shared/contracts/desktop-api";
import { APPLICATION_URL } from "../../electron/security/policies";

const state = vi.hoisted(() => ({
  handlers: new Map<
    string,
    (event: IpcMainInvokeEvent, ...args: unknown[]) => DesktopResult<AppInfo>
  >(),
}));
vi.mock("electron", () => ({
  app: { getVersion: () => "0.0.0" },
  ipcMain: {
    handle: (
      channel: string,
      handler: (
        event: IpcMainInvokeEvent,
        ...args: unknown[]
      ) => DesktopResult<AppInfo>,
    ) => state.handlers.set(channel, handler),
    removeHandler: (channel: string) => state.handlers.delete(channel),
  },
}));
import { registerHandlers } from "../../electron/ipc/register-handlers";

function setup() {
  const frame = { url: APPLICATION_URL };
  const contents = { mainFrame: frame };
  const window = { isDestroyed: () => false, webContents: contents };
  const cleanup = registerHandlers(window as unknown as BrowserWindow, false);
  const invoke = (
    args: unknown[] = [],
    overrides: Record<string, unknown> = {},
  ) => {
    const event = {
      sender: contents,
      senderFrame: frame,
      ...overrides,
    } as unknown as IpcMainInvokeEvent;
    return state.handlers.get(APP_INFO_CHANNEL)!(event, ...args);
  };
  return { frame, contents, window, invoke, cleanup };
}

afterEach(() => state.handlers.clear());

describe("IPC handler 邊界", () => {
  it("拒絕額外參數與大量二進位資料", () => {
    const { invoke } = setup();
    for (const value of [
      null,
      "/private/source.png",
      {},
      new Uint8Array(1024 * 1024),
    ]) {
      expect(invoke([value])).toMatchObject({
        ok: false,
        error: { code: "INVALID_REQUEST" },
      });
    }
  });
  it("拒絕其他視窗、子 frame、未知 URL 與已關閉視窗", () => {
    const { invoke, frame, window } = setup();
    for (const overrides of [
      { sender: {} },
      { senderFrame: { url: APPLICATION_URL } },
      { senderFrame: null },
    ]) {
      expect(invoke([], overrides)).toMatchObject({
        ok: false,
        error: { code: "UNAUTHORIZED_SENDER" },
      });
    }
    frame.url = "https://example.invalid/";
    expect(invoke()).toMatchObject({
      ok: false,
      error: { code: "UNAUTHORIZED_SENDER" },
    });
    frame.url = APPLICATION_URL;
    window.isDestroyed = () => true;
    expect(invoke()).toMatchObject({
      ok: false,
      error: { code: "UNAUTHORIZED_SENDER" },
    });
  });
  it("視窗關閉時移除 handler，避免重開視窗產生重複註冊", () => {
    const { cleanup } = setup();
    expect(state.handlers.has(APP_INFO_CHANNEL)).toBe(true);
    cleanup();
    expect(state.handlers.has(APP_INFO_CHANNEL)).toBe(false);
    setup();
    expect(state.handlers.size).toBe(1);
  });
});
