import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Preset } from "../../shared/contracts/editor";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BrowserWindow, IpcMainInvokeEvent } from "electron";
import type { DesktopResult } from "../../shared/contracts/desktop-api";
import { EDITOR_CHANNELS } from "../../shared/contracts/editor";
import { defaultEffects } from "../../shared/defaults/effects";
import { APPLICATION_URL } from "../../electron/security/policies";
import { DocumentRegistry } from "../../electron/services/document-registry";
const state = vi.hoisted(() => ({
  userData: "/tmp",
  handlers: new Map<
    string,
    (
      event: IpcMainInvokeEvent,
      ...args: unknown[]
    ) => Promise<DesktopResult<unknown>>
  >(),
  open: vi.fn(),
  question: vi.fn(),
}));
vi.mock("electron", () => ({
  app: { getPath: () => state.userData },
  dialog: { showOpenDialog: state.open, showMessageBox: state.question },
  MessageChannelMain: class {},
  ipcMain: {
    handle: (
      channel: string,
      handler: (
        event: IpcMainInvokeEvent,
        ...args: unknown[]
      ) => Promise<DesktopResult<unknown>>,
    ) => state.handlers.set(channel, handler),
    removeHandler: (channel: string) => state.handlers.delete(channel),
  },
}));
import { registerEditorHandlers } from "../../electron/ipc/editor.handlers";

function setup() {
  const frame = { url: APPLICATION_URL },
    contents = { id: 1, mainFrame: frame, send: vi.fn() };
  const window = {
    isDestroyed: () => false,
    webContents: contents,
    on: vi.fn(),
    close: vi.fn(),
  };
  const exports = {
    start: vi.fn(async () => null),
    cancel: vi.fn(async () => {
      throw new Error("UNKNOWN_JOB");
    }),
    dispose: vi.fn(async () => {}),
    active: false,
  };
  const cleanup = registerEditorHandlers(
    window as unknown as BrowserWindow,
    false,
    new DocumentRegistry(),
    exports,
  );
  const invoke = (
    channel: string,
    args: unknown[] = [],
    override: Record<string, unknown> = {},
  ) =>
    state.handlers.get(channel)!(
      {
        sender: contents,
        senderFrame: frame,
        ...override,
      } as unknown as IpcMainInvokeEvent,
      ...args,
    );
  state.open.mockResolvedValue({ canceled: true, filePaths: [] });
  state.question.mockResolvedValue({ response: 0 });
  return { invoke, exports, cleanup, window };
}
afterEach(() => {
  state.handlers.clear();
  vi.clearAllMocks();
});
describe("編輯器 IPC 執行期邊界", () => {
  it("錯誤型別、額外參數與未知文件 ID 不觸發原生操作", async () => {
    const { invoke, cleanup } = setup();
    for (const [channel, args] of [
      [EDITOR_CHANNELS.open, [{}]],
      [EDITOR_CHANNELS.read, ["../source"]],
      [EDITOR_CHANNELS.dirty, [1]],
      [EDITOR_CHANNELS.close, ["00000000-0000-4000-8000-000000000000"]],
    ] as const)
      expect(await invoke(channel, [...args])).toMatchObject({
        ok: false,
        error: { code: "INVALID_REQUEST" },
      });
    expect(state.open).not.toHaveBeenCalled();
    cleanup();
  });
  it("拒絕其他視窗與子 frame，不允許偽造擁有者", async () => {
    const { invoke, cleanup } = setup();
    for (const override of [
      { sender: {} },
      { senderFrame: { url: APPLICATION_URL } },
      { senderFrame: null },
    ])
      expect(await invoke(EDITOR_CHANNELS.open, [], override)).toMatchObject({
        ok: false,
        error: { code: "UNAUTHORIZED_SENDER" },
      });
    expect(state.open).not.toHaveBeenCalled();
    cleanup();
  });
  it("未知匯出工作 ID 不取消其他工作", async () => {
    const { invoke, exports, cleanup } = setup();
    expect(
      await invoke(EDITOR_CHANNELS.cancel, [
        "00000000-0000-4000-8000-000000000000",
      ]),
    ).toMatchObject({ ok: false, error: { code: "INVALID_REQUEST" } });
    expect(exports.cancel).toHaveBeenCalledOnce();
    cleanup();
  });
  it("超量遮色片資料與任意輸出路徑不建立工作", async () => {
    const { invoke, exports, cleanup } = setup();
    const request = {
      documentId: "00000000-0000-4000-8000-000000000000",
      parameters: defaultEffects(),
      mask: { schemaVersion: 1, width: 1, height: 1, strokes: [] },
      format: "png",
      quality: 100,
      preserveAlpha: true,
      background: [0, 0, 0],
    };
    expect(
      await invoke(EDITOR_CHANNELS.export, [
        { ...request, path: "/private/output" },
      ]),
    ).toMatchObject({ ok: false });
    expect(
      await invoke(EDITOR_CHANNELS.export, [
        {
          ...request,
          mask: { ...request.mask, strokes: Array(4097).fill({}) },
        },
      ]),
    ).toMatchObject({ ok: false });
    expect(exports.start).not.toHaveBeenCalled();
    cleanup();
  });
  it("關閉生命週期清除所有 handler，避免重建視窗殘留能力", () => {
    const { cleanup } = setup();
    expect(state.handlers.size).toBe(9);
    cleanup();
    expect(state.handlers.size).toBe(0);
  });
});


describe("第一階段原生對話框決策（模擬對話框，真實 handler 與預設檔案）", () => {
  it.each([0, 1, 2])("換圖前未匯出分支 %i：返回／先匯出／捨棄", async response => {
    const { invoke, cleanup, window } = setup();
    try {
      await invoke(EDITOR_CHANNELS.dirty, [true]);
      state.question.mockResolvedValue({ response });
      expect(await invoke(EDITOR_CHANNELS.open)).toMatchObject({ ok: true, value: null });
      expect(state.question).toHaveBeenCalledOnce();
      expect(state.open).toHaveBeenCalledTimes(response === 2 ? 1 : 0);
      if (response === 1) expect(window.webContents.send).toHaveBeenCalledWith("editor:request-export");
      else expect(window.webContents.send).not.toHaveBeenCalled();
    } finally { cleanup(); }
  });
  it.each([0, 1, 2])("關閉前未匯出分支 %i：只有明確捨棄可關閉", async response => {
    const { invoke, cleanup, window } = setup();
    try {
      await invoke(EDITOR_CHANNELS.dirty, [true]);
      state.question.mockResolvedValue({ response });
      const closing = window.on.mock.calls.find(call => call[0] === "close")![1] as (event: { preventDefault(): void }) => void;
      const preventDefault = vi.fn();
      closing({ preventDefault });
      await vi.waitFor(() => expect(state.question).toHaveBeenCalledOnce());
      await Promise.resolve(); await Promise.resolve();
      expect(preventDefault).toHaveBeenCalledOnce();
      expect(window.close).toHaveBeenCalledTimes(response === 2 ? 1 : 0);
      if (response === 1) expect(window.webContents.send).toHaveBeenCalledWith("editor:request-export");
    } finally { cleanup(); }
  });
  it("匯出進行中不能關閉視窗或換圖", async () => {
    const { invoke, cleanup, window, exports } = setup();
    try {
      exports.active = true;
      expect(await invoke(EDITOR_CHANNELS.open)).toMatchObject({ ok: false, error: { code: "BUSY" } });
      const closing = window.on.mock.calls.find(call => call[0] === "close")![1] as (event: { preventDefault(): void }) => void;
      closing({ preventDefault: vi.fn() });
      await vi.waitFor(() => expect(state.question).toHaveBeenCalledOnce());
      expect(window.close).not.toHaveBeenCalled();
      expect(state.open).not.toHaveBeenCalled();
    } finally { cleanup(); }
  });
  it("預設跨實例保存、取消刪除保留、確認刪除移除，內建預設拒絕刪除", async () => {
    const directory = await mkdtemp(join(tmpdir(), "lumabloom-presets-acceptance-"));
    state.userData = directory;
    let current = setup();
    try {
      const parameters = { ...defaultEffects(), intensity: 0.28 };
      expect(await current.invoke(EDITOR_CHANNELS.savePreset, [{ name: "Acceptance", parameters }])).toMatchObject({ ok: true });
      current.cleanup(); current = setup();
      const result = await current.invoke(EDITOR_CHANNELS.listPresets);
      expect(result.ok).toBe(true);
      const presets = (result as { ok: true; value: Preset[] }).value;
      const saved = presets.find(preset => preset.name === "Acceptance")!;
      expect(saved.parameters).toEqual(parameters);
      state.question.mockResolvedValue({ response: 0 });
      await current.invoke(EDITOR_CHANNELS.deletePreset, [saved.id]);
      const kept = await current.invoke(EDITOR_CHANNELS.listPresets) as { ok: true; value: Preset[] };
      expect(kept.value.some(preset => preset.id === saved.id)).toBe(true);
      state.question.mockResolvedValue({ response: 1 });
      await current.invoke(EDITOR_CHANNELS.deletePreset, [saved.id]);
      const removed = await current.invoke(EDITOR_CHANNELS.listPresets) as { ok: true; value: Preset[] };
      expect(removed.value.some(preset => preset.id === saved.id)).toBe(false);
      const prompts = state.question.mock.calls.length;
      expect(await current.invoke(EDITOR_CHANNELS.deletePreset, ["builtin-soft"])).toMatchObject({ ok: false, error: { code: "INVALID_REQUEST" } });
      expect(state.question.mock.calls.length).toBe(prompts);
    } finally { current.cleanup(); state.userData = "/tmp"; await rm(directory, { recursive: true, force: true }); }
  });
});
