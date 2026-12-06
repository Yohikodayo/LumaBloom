import { build } from "esbuild";
import { mkdir, writeFile } from "node:fs/promises";

await mkdir("dist/gpu-tests", { recursive: true });
await build({
  entryPoints: ["tests/gpu/runner.ts"],
  outfile: "dist/gpu-tests/runner.js",
  bundle: true,
  platform: "browser",
  format: "iife",
  target: "es2022",
});
await writeFile(
  "dist/gpu-tests/index.html",
  `<!doctype html>
<html lang="zh-Hant"><head><meta charset="utf-8"><title>LumaBloom GPU 原型驗證</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'none'; connect-src 'none'"></head>
<body><h1>LumaBloom GPU 原型驗證</h1><pre id="gpu-results">驗證中</pre><script src="./runner.js"></script></body></html>`,
);
