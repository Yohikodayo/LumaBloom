import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BrowserWindow } from "electron";
import type { ExportStatus } from "../../shared/contracts/editor";
import { defaultEffects } from "../../shared/defaults/effects";
import { pngFixture } from "../helpers/encoded-fixtures";

const state = vi.hoisted(() => ({ target: "", failure: "render", statuses: [] as ExportStatus[], terminal: (() => {}) as (value: ExportStatus) => void }));
vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  const { runInNewContext } = await import("node:vm");
  class Port extends EventEmitter {
    peer!: Port;
    closed = false;
    postMessage(data: unknown): void {
      const peer = this.peer;
      queueMicrotask(() => { if (!peer.closed) peer.emit("message", { data }); });
    }
    start(): void {}
    close(): void { this.closed = true; this.emit("close"); }
  }
  class Channel {
    port1 = new Port(); port2 = new Port();
    constructor() { this.port1.peer = this.port2; this.port2.peer = this.port1; }
  }
  class Contents extends EventEmitter {
    setWindowOpenHandler(): void {}
    postMessage(_channel: string, _data: unknown, ports: Port[]): void {
      ports[0]!.on("message", ({ data }: { data: { type: string; sequence: number } }) => {
        if (data.type === "chunk") ports[0]!.postMessage({ ack: data.sequence });
      });
      if (state.failure === "render") ports[2]!.postMessage({ type: "error", code: "GPU_CONTEXT_LOST" });
    }
  }
  class Encoder extends EventEmitter {
    postMessage(_value: unknown, ports: Port[]): void {
      if (state.failure === "encode") ports[1]!.postMessage({ type: "error", code: "ENCODER_TIMEOUT" });
      if (state.failure === "cross-realm") {
        const buffer = runInNewContext("new ArrayBuffer(4)") as ArrayBuffer;
        new Uint8Array(buffer).set([1, 2, 3, 4]);
        ports[1]!.on("message", () => ports[1]!.postMessage({ type: "done" }));
        ports[1]!.postMessage({ type: "chunk", sequence: 0, buffer });
      }
    }
    kill(): boolean { queueMicrotask(() => this.emit("exit", 0)); return true; }
  }
  return {
    BrowserWindow: class {
      webContents = new Contents();
      destroyed = false;
      async loadURL(): Promise<void> {}
      isDestroyed(): boolean { return this.destroyed; }
      destroy(): void { this.destroyed = true; }
    },
    dialog: { showSaveDialog: async () => ({ canceled: false, filePath: state.target }) },
    MessageChannelMain: Channel,
    utilityProcess: { fork: () => new Encoder() },
  };
});

import { ExportCoordinator } from "../../electron/services/export-coordinator";
import { DocumentRegistry } from "../../electron/services/document-registry";

afterEach(() => { state.statuses = []; });
describe("匯出協調器的跨程序失敗回報與清理", () => {
  for (const failure of ["render", "encode", "cross-realm"]) {
    it(failure === "cross-realm" ? "跨 V8 context 的合法編碼結果可完成原子寫入" : `${failure} 的具體錯誤可抵達 UI 且清除暫存、不替換成品`, async () => {
      const root = await mkdtemp(join(tmpdir(), "lumabloom-export-error-"));
      const registry = new DocumentRegistry();
      let coordinator: ExportCoordinator | undefined;
      try {
        const source = join(root, "source.png");
        await writeFile(source, pngFixture());
        state.target = join(root, "destination.png");
        state.failure = failure;
        await writeFile(state.target, "EXISTING");
        const terminal = new Promise<ExportStatus>(resolve => { state.terminal = resolve; });
        const owner = {
          isDestroyed: () => false,
          webContents: { id: 1, send: (_channel: string, value: ExportStatus) => {
            state.statuses.push(value);
            if (value.state !== "running") state.terminal(value);
          } },
        } as unknown as BrowserWindow;
        const document = await registry.add(source, 1);
        coordinator = new ExportCoordinator(owner, registry);
        await coordinator.start({ documentId: document.id, parameters: defaultEffects(), mask: { schemaVersion: 1, width: 2, height: 2, strokes: [] }, format: "png", quality: 100, preserveAlpha: true, background: [0, 0, 0] });
        const result = await terminal;
        await coordinator.dispose();
        expect(result.state).toBe(failure === "cross-realm" ? "completed" : "failed");
        if (failure !== "cross-realm")
          expect(result.message).toContain(failure === "render" ? "GPU_CONTEXT_LOST" : "ENCODER_TIMEOUT");
        expect(result.message).not.toContain(root);
        const { readFile } = await import("node:fs/promises");
        if (failure === "cross-realm") expect(new Uint8Array(await readFile(state.target))).toEqual(new Uint8Array([1, 2, 3, 4]));
        else expect(await readFile(state.target, "utf8")).toBe("EXISTING");
        expect((await readdir(root)).filter(name => name.endsWith(".tmp"))).toEqual([]);
      } finally {
        await coordinator?.dispose();
        await registry.closeOwner(1);
        await rm(root, { recursive: true, force: true });
      }
    });
  }
});
