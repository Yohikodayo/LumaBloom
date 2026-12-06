import { afterEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { runInNewContext } from "node:vm";
import { inspectImage } from "../../src/engine/decode/inspect-image";
import { join } from "../helpers/encoded-fixtures";

/** 模擬 Electron MessagePortMain 的事件包裝，直接執行 utility 入口而非複製編碼流程。 */
class Port extends EventEmitter {
  sent: unknown[] = [];
  responder: (value: unknown) => void = () => {};
  postMessage(value: unknown): void {
    this.sent.push(value);
    this.responder(value);
  }
  start(): void {}
  close(): void {
    this.emit("close");
  }
}
afterEach(() => {
  Reflect.deleteProperty(process, "parentPort");
  vi.resetModules();
});

describe("編碼 utility 的逐列／區塊 ack 協定", () => {
  it("跨 V8 context 的合法 ArrayBuffer 仍可編碼 PNG 與 JPEG", async () => {
    for (const format of ["png", "jpeg"]) {
      vi.resetModules();
      const parent = new EventEmitter();
      Object.defineProperty(process, "parentPort", { value: parent, configurable: true });
      await import("../../electron/utility/encoder");
      const rows = new Port(), output = new Port(), parts: Uint8Array[] = [];
      let sequence = 0;
      rows.responder = () => queueMicrotask(() => {
        if (sequence === 2) {
          rows.emit("message", { data: { type: "end" } });
          return;
        }
        const buffer = runInNewContext("new ArrayBuffer(12)") as ArrayBuffer;
        expect(buffer instanceof ArrayBuffer).toBe(false);
        new Uint8Array(buffer).fill(255);
        rows.emit("message", { data: { type: "row", sequence: sequence++, buffer } });
      });
      const done = new Promise<void>((resolve, reject) => {
        output.responder = (value) => {
          const message = value as { type: string; sequence: number; buffer: ArrayBuffer; code?: string };
          if (message.type === "chunk") {
            parts.push(new Uint8Array(message.buffer));
            queueMicrotask(() => output.emit("message", { data: { ack: message.sequence } }));
          } else if (message.type === "done") resolve();
          else reject(new Error(message.code ?? "ENCODER_FAILED"));
        };
      });
      parent.emit("message", { data: { width: 3, height: 2, format, quality: 100, budget: 8_000_000 }, ports: [rows, output] });
      await done;
      expect(inspectImage(join(parts))).toMatchObject({ format, width: 3, height: 2 });
    }
  });
  it("真正 utility 入口可完成 PNG 與 JPEG，不取得檔案路徑", async () => {
    for (const format of ["png", "jpeg"]) {
      vi.resetModules();
      const parent = new EventEmitter();
      Object.defineProperty(process, "parentPort", {
        value: parent,
        configurable: true,
      });
      await import("../../electron/utility/encoder");
      const rows = new Port(),
        output = new Port(),
        parts: Uint8Array[] = [];
      let row = 0;
      rows.responder = () => {
        queueMicrotask(() => {
          if (row < 9) {
            const buffer = new Uint8Array(13 * 4);
            for (let i = 0; i < 13; i++) {
              buffer[i * 4] = 100;
              buffer[i * 4 + 1] = 140;
              buffer[i * 4 + 2] = 180;
              buffer[i * 4 + 3] = 255;
            }
            rows.emit("message", {
              data: { type: "row", sequence: row++, buffer: buffer.buffer },
            });
          } else rows.emit("message", { data: { type: "end" } });
        });
      };
      const done = new Promise<void>((resolve, reject) => {
        output.responder = (value) => {
          const message = value as {
            type: string;
            sequence: number;
            buffer: ArrayBuffer;
          };
          if (message.type === "chunk") {
            parts.push(new Uint8Array(message.buffer));
            queueMicrotask(() =>
              output.emit("message", { data: { ack: message.sequence } }),
            );
          } else if (message.type === "done") resolve();
          else reject(new Error("ENCODER_FAILED"));
        };
      });
      parent.emit("message", {
        data: { width: 13, height: 9, format, quality: 75, budget: 8_000_000 },
        ports: [rows, output],
      });
      await done;
      expect(inspectImage(join(parts))).toMatchObject({
        format,
        width: 13,
        height: 9,
      });
      expect(row).toBe(9);
      expect(rows.sent).toHaveLength(10);
    }
  });
  it.each([
    { name: "錯誤長度", buffer: new ArrayBuffer(8) },
    { name: "偽造型別標記", buffer: { byteLength: 4, [Symbol.toStringTag]: "ArrayBuffer" } },
    { name: "共享緩衝區", buffer: new SharedArrayBuffer(4) },
    { name: "typed array 而非 buffer", buffer: new Uint8Array(4) },
  ])("拒絕 $name 的列資料且不送出成功完成訊息", async ({ buffer }) => {
    const parent = new EventEmitter();
    Object.defineProperty(process, "parentPort", {
      value: parent,
      configurable: true,
    });
    await import("../../electron/utility/encoder");
    const rows = new Port(),
      output = new Port();
    rows.responder = () =>
      queueMicrotask(() =>
        rows.emit("message", {
          data: { type: "row", sequence: 0, buffer },
        }),
      );
    const failed = new Promise<void>((resolve) => {
      output.responder = (value) => {
        const message = value as { type: string; sequence: number };
        if (message.type === "chunk")
          queueMicrotask(() =>
            output.emit("message", { data: { ack: message.sequence } }),
          );
        else if (message.type === "error") resolve();
      };
    });
    parent.emit("message", {
      data: {
        width: 1,
        height: 1,
        format: "png",
        quality: 100,
        budget: 8_000_000,
      },
      ports: [rows, output],
    });
    await failed;
    expect(output.sent).toContainEqual({ type: "error", code: "INVALID_ROW" });
    expect(
      output.sent.some((v) => (v as { type: string }).type === "done"),
    ).toBe(false);
  });
});
