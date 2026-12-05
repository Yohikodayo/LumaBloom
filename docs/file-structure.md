# LumaBloom 檔案架構與用途

## 閱讀方式

以下是預計建立的檔案架構，不代表全部已實作。
以 Angular 專案作為根目錄，Electron、共用契約與影像引擎各自分離。
只在實作對應功能時建立檔案，不預先產生空模組。

## 根目錄與建置設定

| 路徑 | 用途 |
|---|---|
| AGENTS.md | 開發代理與維護者遵循的實作規範 |
| architecture.md | 程序邊界、渲染流程、色彩與輸出政策 |
| file-structure.md | 本文件，說明路徑與責任 |
| README.md | 安裝、開發、打包與實際使用說明 |
| package.json | 專案資訊、依賴與 npm scripts |
| package-lock.json | 鎖定依賴供 npm ci 使用 |
| .nvmrc | 固定 Node.js 版本 |
| .gitignore | 排除依賴、產物、暫存及機密 |
| angular.json | Angular UI 與匯出 renderer 的建置設定 |
| tsconfig.json | TypeScript 共用嚴格設定 |
| tsconfig.app.json | Angular UI 編譯範圍 |
| tsconfig.electron.json | main、preload 與 utility 編譯範圍 |
| tsconfig.export.json | 匯出 renderer 編譯範圍 |
| electron-builder.yml | app ID、arm64、DMG、資源與簽署設定 |
| eslint.config.mjs | 程式碼靜態檢查 |
| vitest.config.ts | 純邏輯單元測試設定 |
| playwright.config.ts | Electron 整合測試設定 |

app ID 在發布前使用開發者可控制的反向網域值；不要把佔位值當成正式身分。

## Angular 入口與共用部分

| 路徑 | 用途 |
|---|---|
| src/index.html | 主視窗 HTML 入口及 CSP 相關設定 |
| src/main.ts | 啟動 Angular |
| src/styles.scss | 全域樣式入口 |
| src/app/app.component.ts | 應用程式根元件 |
| src/app/app.component.html | 主視窗骨架 |
| src/app/app.component.scss | 根版面樣式 |
| src/app/app.config.ts | 全域 provider 設定 |
| src/app/core/desktop/desktop-api.service.ts | 封裝 preload API；提供具型別的介面 |
| src/app/core/documents/document.service.ts | 匯入、關閉與文件生命週期 |
| src/app/core/errors/error.service.ts | 錯誤代碼轉為使用者訊息 |
| src/app/core/settings/settings.service.ts | 使用者設定存取 |
| src/app/core/rendering/render-scheduler.service.ts | 預覽節流、版本及取消 |
| src/app/share/components/slider-field/slider-field.component.ts | 共用滑桿元件及數值驗證 |
| src/app/share/components/slider-field/slider-field.component.html | 滑桿模板 |
| src/app/share/components/slider-field/slider-field.component.scss | 滑桿樣式 |
| src/app/share/components/color-field/color-field.component.ts | 共用顏色輸入 |
| src/app/share/components/progress-dialog/progress-dialog.component.ts | 進度及取消操作 |
| src/app/share/styles/_tokens.scss | 色彩、間距、字級等設計變數 |
| src/app/share/styles/_controls.scss | 共用表單與控制項樣式 |

採元件同目錄的 .ts／.html／.scss；表中僅列部分模板，其他元件遵循相同慣例。
共用樣式放在 share/styles，不任意使用全域深層選擇器影響其他元件。

## 編輯器功能

| 路徑 | 用途 |
|---|---|
| src/app/features/editor/editor.component.ts | 組合工具列、畫布與參數面板 |
| src/app/features/editor/editor.component.html | 上方工具列、左側影像顯示區與右側參數設定面板 |
| src/app/features/editor/editor.component.scss | 左右雙欄桌面配置、左側彈性寬度與右側獨立捲動 |
| src/app/features/editor/state/editor.store.ts | Signals 編輯狀態及參數快照；獨立管理預覽模式、視角及比對位置等檢視狀態 |
| src/app/features/editor/state/history.store.ts | 有界限的復原／重做紀錄 |
| src/app/features/editor/canvas/preview-canvas.component.ts | Canvas、縮放、平移、效果／原圖／比對顯示、可拖曳分隔線及 GPU 預覽生命週期 |
| src/app/features/editor/toolbar/editor-toolbar.component.ts | 匯入、復原、效果／原圖／比對模式切換及匯出按鈕 |
| src/app/features/editor/panels/bloom-panel.component.ts | Bloom 參數控制 |
| src/app/features/editor/panels/mask-panel.component.ts | 遮色片狀態與編輯入口；進階支援多層清單、範圍組合及工具控制 |
| src/app/features/editor/panels/preset-panel.component.ts | 預設集選擇及儲存 |
| src/app/features/editor/mask/mask-controller.ts | 螢幕位置轉原圖座標、筆刷事件；進階處理漸層控制點與選取層輸入 |
| src/app/features/export/export-dialog.component.ts | 格式、品質、背景與輸出確認 |
| src/app/features/export/export.service.ts | 匯出請求、進度、取消與結束狀態 |

UI 只調整狀態與發出工作，不在 component 內撰寫 Bloom shader 或檔案編碼。

## 獨立影像引擎

| 路徑 | 用途 |
|---|---|
| src/engine/index.ts | 引擎公開 API |
| src/engine/render-engine.ts | 組合各 pass 並管理渲染生命週期 |
| src/engine/gpu/capabilities.ts | 檢查 WebGL、浮點格式及 GPU 上限 |
| src/engine/gpu/context.ts | WebGL context 初始化與失效處理 |
| src/engine/gpu/texture-pool.ts | 貼圖與 framebuffer 重用、記憶體估算 |
| src/engine/gpu/shader-program.ts | shader 編譯、連結與錯誤回報 |
| src/engine/color/srgb.ts | sRGB 與線性 RGB 轉換定義 |
| src/engine/color/alpha.ts | 預乘、反預乘與輸出 alpha 政策 |
| src/engine/passes/threshold.pass.ts | 亮部擷取及光源遮罩 |
| src/engine/passes/bloom.pass.ts | 多尺度光暈調度 |
| src/engine/passes/composite.pass.ts | 原圖與光效的線性合成 |
| src/engine/shaders/fullscreen.vert.glsl | 全螢幕三角形頂點 shader |
| src/engine/shaders/linearize.frag.glsl | sRGB 轉線性 RGB |
| src/engine/shaders/threshold.frag.glsl | 亮度門檻及 soft knee |
| src/engine/shaders/downsample.frag.glsl | 金字塔降採樣 |
| src/engine/shaders/blur.frag.glsl | 有限範圍可分離模糊 |
| src/engine/shaders/upsample.frag.glsl | 上採樣與尺度混合 |
| src/engine/shaders/composite.frag.glsl | 強度、曝光、染色與最終合成 |
| src/engine/shaders/output.frag.glsl | 顯示／輸出編碼與範圍限制 |
| src/engine/mask/mask-rasterizer.ts | 原圖座標遮罩與像素化；進階支援筆刷、漸層及範圍組合的共用規則 |
| src/engine/tiles/tile-planner.ts | 區塊規劃、記憶體及濾鏡 overlap |
| src/engine/tiles/tile-renderer.ts | 依全圖座標渲染、裁除 overlap |
| src/engine/resources/disposable.ts | 資源生命週期介面 |
| src/workers/mask.worker.ts | 遮罩 CPU 工作入口 |

GLSL 必須由建置流程載入字串或作為本機資源封裝；不可依賴開發時的原始碼路徑。
加入 Glare 時才新增 glare.pass.ts 與相對應 shader。

## 匯出 renderer

| 路徑 | 用途 |
|---|---|
| src/export-renderer/index.html | 隱藏匯出視窗入口 |
| src/export-renderer/main.ts | 接收工作、建立 GPU context、分塊渲染 |
| src/export-renderer/export-runner.ts | 工作狀態機、取消及進度 |
| src/export-renderer/pixel-reader.ts | GPU 讀回、列方向轉換及輸出資料整理 |

匯出 renderer 與 Angular 預覽共同使用 src/engine。
其 JavaScript、HTML 與 shader 資源必須納入獨立建置入口及打包清單。

## Electron 桌面層

| 路徑 | 用途 |
|---|---|
| electron/main.ts | 應用程式啟動、退出與單實例政策 |
| electron/windows/main-window.ts | 主視窗及安全設定 |
| electron/windows/export-window.ts | 隱藏匯出視窗及生命週期 |
| electron/preload/index.ts | 主 UI 的最小 contextBridge API |
| electron/preload/export-preload.ts | 匯出視窗專用工作通道 |
| electron/ipc/register-handlers.ts | 集中註冊及清除 IPC handler |
| electron/ipc/document.handlers.ts | 開啟、取得與關閉文件 |
| electron/ipc/export.handlers.ts | 開始、取消與回報匯出 |
| electron/ipc/preset.handlers.ts | 預設集存取 |
| electron/services/document-registry.ts | 管理文件 ID 與私有來源路徑 |
| electron/services/export-coordinator.ts | 渲染、編碼與寫入工作的調度 |
| electron/services/file.service.ts | 驗證與受控檔案串流 |
| electron/services/preset.service.ts | 版本化 JSON 預設集儲存 |
| electron/services/settings.service.ts | userData 設定檔 |
| electron/utility/encoder.ts | 編碼 utility process 入口 |
| electron/utility/encoder-adapter.ts | 封裝選定編碼器與背壓 |
| electron/security/validate-sender.ts | IPC 發送來源及擁有者驗證 |
| electron/security/app-protocol.ts | 正式版受控本機資源協定 |
| electron/menu/application-menu.ts | macOS 選單與快捷鍵 |

utility process 僅接收輸出工作資料，不接受任意輸出路徑；檔案寫入由 main 控制。

## 跨程序契約

| 路徑 | 用途 |
|---|---|
| shared/contracts/desktop-api.ts | window.desktop 公開介面 |
| shared/contracts/document.ts | 文件中繼資料與 ID |
| shared/contracts/effects.ts | 效果參數及單位 |
| shared/contracts/mask.ts | 遮罩座標、筆畫與快照；進階版本定義有序子範圍、組合操作與圖層歸屬 |
| shared/contracts/presets.ts | 預設集資料及 schemaVersion |
| shared/contracts/export.ts | 格式、工作 ID、進度與取消協定 |
| shared/contracts/errors.ts | 可跨程序傳送的錯誤結構 |
| shared/validation/ | 外部參數的執行期驗證 |
| shared/defaults/ | 參數預設值及限制範圍 |
| shared/versioning/ | 設定與預設集的格式升級 |

型別宣告不能取代執行期驗證。此目錄不得 import Angular、Electron 或 Node.js API。
window.desktop 的全域型別宣告放在 src/types/desktop.d.ts。

## 資源、測試與腳本

| 路徑 | 用途 |
|---|---|
| public/icons/ | 介面圖示 |
| public/presets/ | 隨軟體附帶的版本化預設集 |
| build/icon.icns | macOS 應用程式圖示 |
| build/entitlements.mac.plist | 簽署時依實際需要配置的權限 |
| scripts/dev.mjs | 開發伺服器就緒後啟動 Electron，統一清理程序 |
| scripts/build-electron.mjs | 編譯桌面程式與 preload |
| scripts/build-export.mjs | 編譯匯出 renderer 與必要資源 |
| scripts/check-package.mjs | 檢查打包內容、必要資源與機密排除 |
| tests/unit/ | 色彩、參數、座標與資料驗證測試 |
| tests/gpu/ | 實際 WebGL 渲染與分塊對照測試 |
| tests/integration/ | IPC、取消、編碼與檔案寫入測試 |
| tests/e2e/ | Electron 匯入至輸出的關鍵流程 |
| tests/fixtures/ | 小型合成影像，不放使用者原始照片 |
| docs/features.md | 功能需求、操作行為與光效控制語意 |
| docs/ROADMAP.md | 開發階段、待辦項目、進度與階段驗收 |
| docs/color-policy.md | 色彩轉換與透明度詳細規格 |
| docs/performance.md | 實機耗時、記憶體與測試條件 |
| docs/release.md | 版本、簽署、公證、DMG 驗證及發布流程 |

GPU 測試需要真正的 WebGL 執行環境，不在純 Node 測試中假裝已驗證 shader。
僅在採用特定測試 runner 或編碼器後新增相應設定與資源。

## 建置產物與使用者資料

| 路徑 | 用途 | 版控 |
|---|---|---|
| node_modules/ | 安裝依賴 | 排除 |
| dist/renderer/ | Angular 正式 UI | 排除 |
| dist/export-renderer/ | 匯出視窗程式與資源 | 排除 |
| dist/electron/ | main、preload、utility 編譯結果 | 排除 |
| release/ | .app、.dmg 與建置資訊 | 排除 |
| coverage/ | 測試覆蓋報告 | 排除 |
| app.getPath('userData')/presets/ | 使用者預設集 | 不在專案內 |
| app.getPath('userData')/settings.json | 使用者偏好 | 不在專案內 |

dist 的具體產物結構需由建置設定保證，與 Electron 載入位置一致。
原始圖片、憑證、金鑰、權杖及個人路徑不得提交至專案。
