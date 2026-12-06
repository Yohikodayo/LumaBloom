import { build } from "esbuild";
import { mkdir, writeFile } from "node:fs/promises";

await mkdir("dist/renderer/export", { recursive: true });
await build({
  entryPoints: ["src/export-renderer/main.ts"],
  outfile: "dist/renderer/export/main.js",
  bundle: true,
  platform: "browser",
  format: "esm",
  target: "es2022",
});
await writeFile(
  "dist/renderer/export/index.html",
  '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>LumaBloom Export</title></head><body><script type="module" src="./main.js"></script></body></html>',
);
