import { afterEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MessagePortMain } from "electron";
vi.mock("electron", () => ({ MessageChannelMain: class {} }));
import { sendDocument } from "../../electron/services/document-stream";
import { DocumentRegistry } from "../../electron/services/document-registry";

class Port extends EventEmitter {
  messages: { type: string; sequence?: number; buffer?: ArrayBuffer }[] = [];
  postMessage(message: {
    type: string;
    sequence?: number;
    buffer?: ArrayBuffer;
  }): void {
    this.messages.push(message);
    if (message.type === "chunk")
      queueMicrotask(() =>
        this.emit("message", { data: { ack: message.sequence } }),
      );
  }
  start(): void {}
}
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { force: true, recursive: true })),
  );
});
describe("文件串流", () => {
  it("逐 1 MiB 有界傳送並等待正確 ack，不傳送私人路徑", async () => {
    const root = await mkdtemp(join(tmpdir(), "lumabloom-stream-"));
    roots.push(root);
    const path = join(root, "source.png");
    const bytes = new Uint8Array(2 * 1024 * 1024 + 19);
    bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
    await writeFile(path, bytes);
    const registry = new DocumentRegistry(),
      document = await registry.add(path, 1),
      port = new Port();
    try {
      await sendDocument(port as unknown as MessagePortMain, document);
      expect(port.messages.map((m) => m.type)).toEqual([
        "chunk",
        "chunk",
        "chunk",
        "end",
      ]);
      expect(
        port.messages
          .filter((m) => m.buffer)
          .every((m) => m.buffer!.byteLength <= 1024 * 1024),
      ).toBe(true);
      expect(port.messages.every((m) => !("path" in m))).toBe(true);
    } finally {
      await registry.closeOwner(1);
    }
  });
  it("來源修改或預先取消時不傳送成功結尾", async () => {
    const root = await mkdtemp(join(tmpdir(), "lumabloom-stream-"));
    roots.push(root);
    const path = join(root, "source.png");
    await writeFile(path, new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]));
    const registry = new DocumentRegistry(),
      document = await registry.add(path, 1),
      port = new Port();
    try {
      const abort = new AbortController();
      abort.abort();
      await expect(
        sendDocument(
          port as unknown as MessagePortMain,
          document,
          abort.signal,
        ),
      ).rejects.toThrow("CANCELLED");
      await writeFile(path, new Uint8Array(20));
      await expect(
        sendDocument(port as unknown as MessagePortMain, document),
      ).rejects.toThrow("SOURCE_CHANGED");
      expect(port.messages).toHaveLength(0);
    } finally {
      await registry.closeOwner(1);
    }
  });
});
