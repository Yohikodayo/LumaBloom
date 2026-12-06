# LumaBloom

macOS Apple Silicon 離線照片光暈編輯器，採 Angular 21、Electron 與 WebGL 2。左側顯示影像，右側調整參數；不需 Photoshop、登入或雲端服務。名稱仍為工作名稱。

## 目前狀態

第一階段主要功能已實作，使用者已確認照片可匯入；尚未完成桌面整體驗收。2026-12-06 的型別檢查、ESLint、115 項測試、正式建置及 `.app` 封裝檢查通過。瀏覽器中的 74 項真實 GPU／編解碼檢查通過（含 5120×7680 三層 PNG／JPEG 完整編碼及解碼）；這不等於 Electron 桌面流程通過。

使用者手動啟動後已確認照片匯入成功；目前代理環境中的 Electron 45.6.1 自動化測試仍在 macOS 初始化時 SIGABRT，打包版自動化流程測試亦無法啟動。DMG 建立被系統磁碟映像服務阻擋：`hdiutil: create failed - Device not configured`。目前可產生 ad-hoc 簽章的 `.app`，沒有可交付的 DMG。剩餘項目見 [第一階段驗證狀態](docs/validation/phase-1-status-2026-12-06.md)。詳見 [驗收紀錄](docs/validation/phase-1-acceptance.md)。

## 安裝與啟動

使用 Node.js **24.16.0**、npm **11.13.0**，依賴由鎖定檔固定。從專案根目錄執行：

```sh
nvm install
nvm use
npm ci
npm run dev
```

首次安裝需要網路下載 npm 套件與 Electron。應用程式本身使用本機資源。Electron 45 採首次使用時安裝二進位；若預設快取不可寫，可明確指定專案快取：

```sh
electron_config_cache="$PWD/.cache/electron" node node_modules/electron/install.js
```

`dev` 先建置 export renderer、main／preload，啟動 Angular，確認 `127.0.0.1:4200` 就緒後啟動 Electron。4200 已被占用時停止，避免連到其他專案。修改 main／preload 需停止並重新執行；關閉 Electron 或 Ctrl+C 會清理開發程序。

開發不使用 Xcode 專案；打包會呼叫 macOS `codesign`、`hdiutil` 等工具。應用執行時沒有 Python、雲端服務或原生 Node 擴充依賴；electron-builder 的 DMG 建置工具可能使用其自帶 Python，屬建置工具。

## 使用流程

1. 按「匯入影像」，透過原生對話框選擇 JPEG／PNG。
2. 調整門檻、柔和過渡、原圖像素半徑、強度、光效曝光與染色。介面強度以百分比表示，100% 對應引擎倍率 1；半徑可切換原圖 px／短邊比例，半徑範圍為 0–8192 原圖 px，大半徑以自適應金字塔處理。
3. 在遮色片區啟用編輯，繪製恢復發光範圍，擦除抑制光源；筆刷大小為原圖像素直徑。遮罩作用於光源擷取，光暈仍可向周圍擴散。
4. 切換效果／原圖／比對；比對左側原圖、右側效果。滑鼠滾輪縮放，空白鍵或 Alt 配合拖曳平移。「適應畫面」重設視角。
5. 復原／重做參數、筆畫及預設套用。預設集只保存效果參數，不保存照片或遮罩。
6. 按「匯出成品」，選格式、品質、背景，再透過原生儲存對話框選目的地。進度區可取消，待清理完成才回報取消。

上述為已實作操作；目前桌面環境的完整流程仍待驗收。匯出始終使用原圖尺寸與效果快照，不包含比對線、文字或遮罩疊色。原圖不覆寫；成品匯出不是完整專案儲存。

| 格式 | 品質 | 透明度 |
|---|---|---|
| JPEG | 100%、75%、50%；全部為有損，不改變尺寸 | 合成指定背景 |
| PNG | 無損，不使用品質百分比 | 保留來源 alpha 或合成背景 |

輸出固定 **8-bit sRGB**，不保留 ICC、EXIF、HDR 或高位深。保留 alpha 時，光效受來源透明度限制。支援嵌入常見 RGB matrix/TRC ICC v2／v4 的 JPEG／PNG（如 sRGB、Adobe RGB、Display P3），依描述檔轉為 sRGB；未標記來源按 sRGB 解讀。損壞、CMYK、LUT-only 或其他未支援的描述檔明確拒絕。JPEG 編碼器實際格式尺寸上限為每邊 65,535 像素。詳見 [色彩政策](docs/color-policy.md)。

匯入不設固定檔案大小／解析度配額；實際解碼器、記憶體與 GPU 能力仍有限。來源 bitmap 需保留於記憶體，分塊輸出不等於完全不需要全圖解碼。必須支援 WebGL 2／RGBA16F；能力不足時回報錯誤，不切換為另一種畫質。

## 檢查與打包

| 指令 | 用途 |
|---|---|
| `npm run typecheck` | Angular 模板、桌面、Worker、shared 與測試型別 |
| `npm run lint` | ESLint 與模組匯入邊界 |
| `npm test` | 115 項邏輯、檔案、IPC、串流與編碼協定測試 |
| `npm run build:gpu-tests` | 獨立 GPU 數值驗證頁；不隨產品封裝 |
| `npm run build` | Angular、遮罩 Worker、export renderer、main、兩份 preload、encoder utility |
| `npm run test:e2e` | 正式本機協定桌面啟動煙霧測試 |
| `npm run test:workflow` | 原生文件授權、歷史、PNG／JPEG、取消、寫入失敗清理 |
| `npm run pack:mac` | arm64 `.app`、ad-hoc 簽章及封裝檢查 |
| `npm run test:packaged` | 對 `release/mac-arm64/LumaBloom.app` 執行同一流程測試 |
| `npm run dist:mac` | 建置 arm64 `.app`／DMG 並檢查封裝 |

```sh
npm run typecheck
npm run lint
npm test
npm run test:e2e
npm run test:workflow
npm run pack:mac
npm run test:packaged
npm run dist:mac
```

桌面測試與 DMG 指令目前有上述環境阻礙，不能視為已通過。流程測試使用獨立暫存設定與合成來源，只替換原生對話框的選擇結果，保留真實 IPC、GPU、編碼與寫入，並阻擋 HTTP／HTTPS。

封裝使用已安裝的 `node_modules/electron/dist`，不另下載另一份 Electron。正式入口為 `app://lumabloom/`，CSP 與 Angular 樣式 nonce 禁止遠端程式碼。Angular 磁碟快取暫停使用，避免此環境曾出現的原生記憶體釋放錯誤。

## 交付與限制

`.app` 位於 `release/mac-arm64/LumaBloom.app`。最低系統設定為 macOS 13，尚未於 macOS 13 實機驗證。套件版本維持開發版 `0.0.0`，圖示暫用 Electron 預設圖示。

發行方式為直接提供 `.dmg`，由使用者自行下載安裝；不上架 Mac App Store，不送 Apple 審核或公證，也不要求 Developer ID。保留 **ad-hoc 簽章**及封裝完整性檢查。app ID 目前為開發用途的 `local.lumabloom.development`；公開發布前仍需更換正式 ID、圖示並完成最終 DMG 安裝與功能驗收。目前的啟動與 DMG 建立阻礙尚未解決，不因取消公證需求而視為可發布。

### 使用者自行安裝

以下為成功發布 DMG 後的安裝方式，目前尚無已驗收 DMG：

1. 從本專案發布來源下載符合 Apple Silicon 的 DMG，開啟後將 LumaBloom 拖入「應用程式」。
2. 從「應用程式」啟動。若 macOS 因未經驗證的開發者而阻擋，確認下載來源後，至「系統設定 → 隱私權與安全性」對此 App 選擇「強制打開」，再確認開啟。

步驟依 [Apple 首次開啟說明](https://support.apple.com/zh-tw/102445)。公司或學校管理的裝置可能限制手動允許；不要求使用者停用全系統 Gatekeeper。

多圖層匯出使用逐層／逐頻帶累加及有界快取，不要求所有光暈場同時常駐；快取不足時重算，不降低解析度或停用圖層。更新後須先停止舊開發程序，再執行 `npm run dev`，以載入新的 main、utility 與匯出 renderer。

光效圖層已支援新增、移除、選取與啟停，每層保存獨立參數與筆刷遮色片，上限 32 層；最後一層保留，可取消全部勾選以停用光效。新增、移除、啟停與效果編輯可復原重做。預設集與重設只作用於選取層。

進階遮色片、圖層命名／複製、RAW、HDR、完整 ICC、專案檔、批次與 Intel 支援依 [路線圖](docs/ROADMAP.md) 後續實作。

## 文件

- [技術架構](docs/architecture.md)
- [檔案結構](docs/file-structure.md)
- [功能規格](docs/features.md)
- [色彩政策](docs/color-policy.md)
- [驗收紀錄](docs/validation/phase-1-acceptance.md)
- [效能紀錄](docs/performance.md)
- [打包與發布](docs/release.md)

### 匯出錯誤診斷

匯出失敗會顯示具體階段與錯誤代碼：`RESOURCE_BUDGET_EXCEEDED` 為可用記憶體不足、`SOURCE_CHANGED` 需重新匯入來源、`EACCES`／`EPERM`／`EROFS` 需改選可寫入的目的地，`ENOSPC` 為磁碟空間不足。大圖匯出改依剩餘預算調度；失敗仍保護既有成品。修改匯出程式後需停止並重新執行 `npm run dev`。

### 光效控制參考

右側面板依參考圖分組，提供漫反射、預設集、百分比強度、原圖半徑比例、HSV 著色及遮色片。色相／飽和度／亮度只編輯光效目標色。已加入大範圍柔光、條紋旋轉／細節、霧化增強、RGB 擴散色散與原圖取色，詳見 [光暈視覺參考](docs/glow-reference.md)。

使用參考光感：選擇「漫射柔光人像」，按照片尺寸將半徑調成 20%，再調整門檻與強度。條紋模式提供方向及細節；按「取色」再點照片可取得原圖目標色，Esc 取消，復原可還原取色。切換模式保留進階設定，匯出沿用同一份效果模型。
