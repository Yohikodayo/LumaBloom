# LumaBloom 檔案結構與用途

以下列出目前實際模組。後續功能不預先建立空殼；實作狀態與驗收見 [ROADMAP](ROADMAP.md)及[驗收紀錄](validation/phase-1-acceptance.md)。

## 根目錄與建置

| 路徑 | 用途 |
|---|---|
| AGENTS.md | 專案規範與交付準則 |
| package.json／package-lock.json | 指令、固定依賴與 npm 重現安裝 |
| .nvmrc／.npmrc | Node 版本、精確依賴與 engine 檢查 |
| angular.json | renderer 輸出、Worker 設定與正式開發工具替換 |
| tsconfig*.json | strict、DOM／Node／Worker 與測試邊界 |
| eslint.config.mjs／vitest.config.ts | 靜態限制與單元測試 |
| electron-builder.yml | arm64、資源、ad-hoc 簽章及 DMG |
| scripts/dev.mjs | 開發程序、就緒檢查與清理 |
| scripts/build-electron.mjs | 四個桌面入口的單檔 CommonJS |
| scripts/build-export.mjs | sandbox 匯出 renderer 與 HTML |
| scripts/build-gpu-tests.mjs | 不隨產品封裝的獨立數值驗證頁 |
| scripts/check-package.mjs | 深層簽章、資源與封裝內容檢查 |

## Angular 與互動

| 路徑 | 用途 |
|---|---|
| src/main.ts／src/index.html／src/styles.scss | Angular 入口、HTML 與全域 SCSS |
| src/app/app.component.ts／.html／.scss | 根元件；模板及樣式同目錄 |
| src/app/app.config.ts | Angular providers |
| src/app/core/desktop/desktop-api.service.ts | 已驗證桌面橋接、連線狀態與錯誤 |
| src/app/core/documents/document.service.ts | 文件傳輸、解碼、替換與釋放 |
| src/app/core/rendering/preview.service.ts | GPU、遮罩 Worker、節流、過期工作、預覽與釋放 |
| src/app/features/editor/editor.component.ts／.html／.scss | 左影像／右參數、參數與遮罩狀態、預設集及匯出對話框 |
| src/app/features/editor/state/control-values.ts | 原圖半徑百分比與 sRGB HSV 換算 |
| src/app/features/editor/state/layers.ts | 獨立圖層建立、新增、相鄰選取與移除；完整歷史快照 |
| src/app/features/editor/state/history.store.ts | 記憶體有界的復原／重做 |
| src/app/features/editor/canvas/preview-canvas.component.ts／.html／.scss | 2D 顯示、共享視角、比對線與原圖座標筆刷；不持有 GPU |
| src/app/share/directives/value-model.directive.ts | 型別化 input／select／checkbox 綁定 |
| src/app/share/styles/_tokens.scss | 共用設計變數 |
| src/app/development-tools.ts | 開發用合成來源與 GPU harness |
| src/app/development-tools.production.ts | 正式替換，移除驗證工具依賴 |
| src/workers/mask.worker.ts | 原圖座標遮罩光柵化 |
| src/export-renderer/main.ts | 全解析度分塊、遮罩及逐列背壓傳輸 |

## 獨立引擎

`src/engine` 不引入 Angular、Electron 或 Node.js；`index.ts` 提供公開入口。

| 路徑 | 用途 |
|---|---|
| render-engine.ts | 自適應多尺度 Bloom、條紋、霧化／色散、GPU pass 與資源生命週期 |
| gpu/capabilities.ts | WebGL 2／RGBA16F／GPU 上限檢查 |
| gpu/shader-program.ts／shader-sources.ts | shader 程式與隨模組打包的 GLSL ES 3.00 |
| color/srgb.ts／alpha.ts | 線性 RGB、預乘 alpha 與背景政策 |
| passes/threshold.pass.ts | 可驗證的柔和門檻語意 |
| decode/inspect-image.ts／decode-image.ts | 來源結構／色彩／EXIF 檢查、sRGB bitmap 與區塊讀取 |
| decode/sample-color.ts | 從原圖讀取 1×1 sRGB 像素供取色 |
| decode/icc-profile.ts | RGB ICC matrix/TRC 驗證及受預算限制的 iCCP 解壓 |
| mask/mask-rasterizer.ts | 原圖座標、筆刷硬度、插值與預覽尺度 |
| tiles/bloom-geometry.ts | 自適應降採樣、最大通道核、方向投影與完整濾鏡支援範圍 |
| tiles/tile-planner.ts／tile-renderer.ts | 全圖格線、完整 overlap、惰性分塊、背壓與取消 |
| encoding/png-encoder.ts | 逐列 RGBA8、sRGB chunk、DEFLATE 無損編碼 |
| encoding/jpeg-encoder.ts | 第一方 baseline JFIF 4:4:4、DCT、量化及串流位元輸出 |
| formats/png.ts | PNG chunk 與 CRC |
| jobs/export-budget.ts | 扣除來源、頻帶及編碼器後，按剩餘記憶體配置匯出渲染預算 |
| jobs/document-port.ts | 來源 MessagePort、序號確認、預算及取消 |
| errors.ts | 錯誤代碼與繁體中文訊息 |

## 桌面與契約

| 路徑 | 用途 |
|---|---|
| electron/main.ts | 生命週期、選單、協定及標準測試設定隔離 |
| electron/windows/main-window.ts | sandbox 主視窗、來源／導覽限制 |
| electron/preload/index.ts | 最小桌面 API 與來源 port 轉送 |
| electron/preload/export-preload.ts | 工作專屬匯出 port 轉送 |
| electron/ipc/register-handlers.ts／editor.handlers.ts | 環境／文件／預設集／匯出 IPC、資料及擁有者驗證 |
| electron/security/policies.ts／app-protocol.ts | 來源／資源路徑限制、CSP 與 Angular nonce |
| electron/services/document-registry.ts | 私有來源 FileHandle／路徑與文件 ID |
| electron/services/document-stream.ts | 有確認／背壓的來源傳輸 |
| electron/services/preset.service.ts | 使用者 JSON、版本驗證與原子持久化 |
| electron/services/export-coordinator.ts | 隱藏 renderer、utility、通道、進度與取消清理 |
| electron/services/atomic-output.ts | 排他暫存寫入、fsync、rename 與失敗清理 |
| electron/utility/encoder.ts | 編碼入口、逐列／逐筆確認，不自行開檔 |
| shared/contracts/ | AppInfo、DesktopApi、文件／遮罩／預設集／匯出／效果型別 |
| shared/defaults/effects.ts | 共用範圍、預設與單位 |
| shared/validation/ | unknown 邊界驗證、標準結果及白名單匯出錯誤代碼 |

## 測試與文件

| 路徑 | 用途 |
|---|---|
| tests/unit/ | 21 檔、93 項數值／狀態／檔案／IPC／串流／編碼測試 |
| tests/helpers/ | 合成影像、來源結構與獨立 Float64 參考；不進產品 |
| tests/gpu/ | 真實 WebGL、分塊、縮圖、codec 與 EXIF harness |
| tests/e2e/desktop.test.mjs | 正式本機協定桌面煙霧測試 |
| tests/e2e/workflow.test.mjs | 開發／打包版離線原生工作流程，隔離設定與檔案 |
| docs/glow-reference.md | 使用者提供的光感／控制參考、已實作範圍與引擎缺口 |
| docs/features.md／ROADMAP.md | 功能行為與分階段進度 |
| docs/architecture.md／color-policy.md | 程序與演算法政策 |
| docs/validation/phase-1-acceptance.md | 最新驗收證據與尚存阻礙 |
| docs/performance.md／release.md | 實測限制、打包與簽署狀態 |

## 產物與使用者資料

`dist/renderer/` 包含 Angular／Worker 及 `export/`；`dist/electron/` 包含四個桌面入口。`release/mac-arm64/LumaBloom.app` 為 arm64 本機產物，`release/`／`dist/`／依賴／快取不進 Git。沒有外部 shader 或 WASM 檔案需另行複製。

預設集存於 Electron userData 的 `presets/`，名稱不作路徑；來源路徑只保留於 main。匯出同目錄暫存檔為 `.lumabloom-ID.tmp`，完成前不替換既有成品；取消或失敗需清理。

| 新增路徑 | 用途 |
|---|---|
| src/engine/tiles/streamed-renderer.ts | 逐頻帶／逐層合成、低解析度光暈場與有界快取 |
| src/engine/encoding/tile-row-writer.ts | 有效區塊組合為完整編碼列、背壓與末列完整性驗證 |
| tests/unit/streamed-renderer.test.ts | 32 層快取汰換、預算不足與取消 |
| tests/unit/tile-row-writer.test.ts | 不等寬末塊、不等高末頻帶、列順序與不完整輸出拒絕 |
