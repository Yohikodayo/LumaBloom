import { build } from "esbuild";
import { mkdir } from "node:fs/promises";

await mkdir("dist/electron", { recursive: true });
// sandbox preload 必須是單一 CommonJS 檔，僅保留 Electron 的受控 require。
await build({
  entryPoints: {
    main: "electron/main.ts",
    preload: "electron/preload/index.ts",
    "export-preload": "electron/preload/export-preload.ts",
    encoder: "electron/utility/encoder.ts",
  },
  outdir: "dist/electron",
  outExtension: { ".js": ".cjs" },
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  external: ["electron"],
  sourcemap: false,
});
