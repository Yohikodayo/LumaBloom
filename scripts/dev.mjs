import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { once } from "node:events";

const require = createRequire(import.meta.url);
const children = new Set();
const abort = new AbortController();
let stopping = false;

function launch(executable, args) {
  const child = spawn(executable, args, {
    stdio: "inherit",
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "" },
  });
  children.add(child);
  child.once("exit", () => children.delete(child));
  child.once("error", () => {
    console.error("DEV_START_FAILED: 無法啟動開發程序。");
    void shutdown(1);
  });
  return child;
}

async function shutdown(code) {
  if (stopping) return;
  stopping = true;
  abort.abort();
  const active = [...children];
  for (const child of active) child.kill("SIGTERM");
  await Promise.race([
    Promise.all(active.map((child) => once(child, "exit").catch(() => {}))),
    delay(2000),
  ]);
  for (const child of children) child.kill("SIGKILL");
  process.exitCode = code;
}

for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => void shutdown(0));

try {
  await import("./build-export.mjs");
  const build = launch(process.execPath, ["scripts/build-electron.mjs"]);
  const [code] = await once(build, "exit");
  if (code !== 0) throw new Error("BUILD_FAILED");
  // 已佔用的埠不得接管，以免 Electron 載入其他專案的內容。
  const { createServer } = await import("node:net");
  const probe = createServer();
  await new Promise((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(4200, "127.0.0.1", resolve);
  });
  await new Promise((resolve) => probe.close(resolve));
  const server = launch(process.execPath, [
    "node_modules/@angular/cli/bin/ng.js",
    "serve",
    "--host",
    "127.0.0.1",
    "--port",
    "4200",
  ]);
  server.once("exit", () => {
    if (!stopping) void shutdown(1);
  });
  const deadline = Date.now() + 60_000;
  let ready = false;
  while (!abort.signal.aborted && Date.now() < deadline) {
    try {
      const response = await fetch("http://127.0.0.1:4200/", {
        signal: AbortSignal.timeout(1000),
      });
      ready =
        response.ok && (await response.text()).includes("<lumabloom-root>");
      if (ready) break;
    } catch {
      /* 伺服器編譯期間繼續等待。 */
    }
    await delay(200, undefined, { signal: abort.signal });
  }
  if (!ready || stopping) throw new Error("DEV_SERVER_TIMEOUT");
  const electron = launch(require("electron"), [".", "--development"]);
  electron.once("exit", (exitCode) => void shutdown(exitCode ?? 1));
} catch (error) {
  if (!stopping) {
    const code =
      error instanceof Error && "code" in error ? error.code : undefined;
    if (code === "EADDRINUSE" || code === "EPERM" || code === "EACCES") {
      console.error(
        "DEV_PORT_UNAVAILABLE: 無法監聽 127.0.0.1:4200，請確認埠占用與本機網路權限。",
      );
    } else {
      console.error("DEV_START_FAILED: 請確認依賴、建置結果與 4200 埠。");
    }
    await shutdown(1);
  }
}
