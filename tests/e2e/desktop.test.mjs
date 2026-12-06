import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);

test(
  "正式本機協定啟動 Angular、受控橋接與真實 GPU 能力檢查",
  { timeout: 45_000 },
  async () => {
    const profile = await mkdtemp(join(tmpdir(), "lumabloom-smoke-"));
    const child = spawn(require("electron"), [".", "--smoke-test", `--user-data-dir=${profile}`], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    let diagnostics = "";
    child.stdout.setEncoding("utf8").on("data", (data) => {
      output += data;
    });
    child.stderr.setEncoding("utf8").on("data", (data) => {
      diagnostics += data;
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), 40_000);
    try {
      const { code, signal } = await new Promise((resolve, reject) => {
        child.once("error", reject);
        child.once("exit", (code, signal) => resolve({ code, signal }));
      });
      assert.equal(
        code,
        0,
        `Electron failed (${signal ?? code}): ${diagnostics}`,
      );
      const line = output
        .split("\n")
        .find((line) => line.startsWith("LUMABLOOM_SMOKE:"));
      assert.ok(line, "缺少桌面啟動驗證結果");
      const result = JSON.parse(line.slice("LUMABLOOM_SMOKE:".length));
      assert.equal(result.title, "LumaBloom");
      assert.equal(result.node, "undefined");
      assert.equal(result.process, "undefined");
      assert.deepEqual(
        result.apiKeys.sort(),
        [
          "getAppInfo",
          "openImage",
          "requestDocument",
          "closeDocument",
          "setDirty",
          "listPresets",
          "savePreset",
          "deletePreset",
          "startExport",
          "cancelExport",
          "onExportStatus",
          "onExportRequested",
        ].sort(),
      );
      assert.equal(result.info.ok, true);
      assert.equal(result.ready, true);
      assert.ok(["supported", "unsupported"].includes(result.gpu));
      assert.ok(!diagnostics.includes("Content Security Policy"));
      assert.ok(!diagnostics.includes("Unable to load preload"));
    } finally {
      clearTimeout(timer);
      child.kill("SIGKILL");
      await rm(profile, { recursive: true, force: true });
    }
  },
);
