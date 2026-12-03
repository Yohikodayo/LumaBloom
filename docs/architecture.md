# LumaBloom 技術架構

## 1. 目標與範圍

建立 macOS 獨立影像光效編輯器，透過 Angular 操作、Electron 桌面整合與 WebGL 2 運算提供非破壞式 Bloom。
首版支援 Apple Silicon、JPEG／PNG、單一文件、單一 Bloom 效果與筆刷遮罩。
不依賴 Photoshop，不承諾重現 Oniric 的專有演算法或相同畫質。

本文描述目標架構；現階段僅交付規格，沒有宣告應用程式已完成。
技術基準與交付規範見 AGENTS.md，完整路徑規劃見 file-structure.md。

## 2. 技術決策

| 層級 | 技術 | 決策原因 |
|---|---|---|
| 介面 | Angular 21、Standalone、Signals、SCSS | 管理編輯狀態、參數面板及互動 |
| 非同步工作 | RxJS 與具工作 ID 的任務協定 | 管理節流、取消、進度與過期結果 |
| 桌面整合 | Electron main、preload、IPC | 檔案對話框、視窗與應用程式生命週期 |
| 影像引擎 | TypeScript、WebGL 2、GLSL ES 3.00 | GPU 多次渲染與浮點運算 |
| CPU 支援 | Web Worker | 遮罩處理與可轉移的 CPU 工作 |
| 匯出編碼 | Electron utility process、純 JS／WASM 編碼器 | 隔離高成本 PNG／JPEG 編碼 |
| 打包 | electron-builder | 產生 macOS .app 與 .dmg |

版本需於初始化時驗證相容性並鎖定。編碼器在原型階段確認記憶體使用、漸進寫入能力與授權後選定，不預先指定未驗證套件。
MVP 不使用原生 Node 模組，避免將原生編譯與 ABI 相容性帶入第一版。

## 3. 程序與責任

| 執行環境 | 責任 | 禁止事項 |
|---|---|---|
| UI renderer | Angular、互動預覽 Canvas、解碼與影像引擎預覽 | 任意檔案存取、任意 IPC |
| Electron main | 文件控制代碼、原生對話框、受控讀寫、工作調度 | 執行重型影像迴圈或編碼 |
| preload | 經驗證的最小桌面 API | 暴露完整 ipcRenderer、Node 或路徑 API |
| export renderer | 隱藏且有 sandbox 的 BrowserWindow，執行全尺寸 GPU 分塊渲染 | 遠端導覽、任意檔案操作 |
| encoder utility | 接收影像區塊、編碼、回傳輸出資料流 | 自行開啟任意目的路徑 |
| Web Worker | 可獨立執行的遮罩與 CPU 工作 | 操作 Angular 狀態或 DOM |

預覽 WebGL context 留在 UI renderer 的 Canvas；MVP 不強制採用 OffscreenCanvas。
獨立匯出 renderer 避免長時間匯出阻塞 UI，但仍共用系統 GPU 與記憶體，不能保證完全沒有資源競爭。
大量資料用受控 MessagePort／可轉移 ArrayBuffer 傳遞，避免經 contextBridge 或 JSON 重複複製。
由 main 建立及綁定工作專屬通道；完成或取消時關閉通道。

## 4. 資料模型

| 模型 | 主要內容 |
|---|---|
| SourceDocument | 文件 ID、尺寸、原始格式、透明度、來源色彩資訊、解碼狀態 |
| EffectParameters | schemaVersion、threshold、softKnee、radiusPx、intensity、exposureEv、colorize |
| MaskDocument | 原圖尺寸、遮罩筆畫／快照、座標版本 |
| EditSession | 文件 ID、參數、遮罩版本、復原重做堆疊、dirty 狀態 |
| Preset | 格式版本、名稱、效果參數；不含原圖路徑與遮罩 |
| RenderRequest | 工作 ID、狀態版本、目的、輸出尺寸、參數快照、遮罩版本 |
| ExportOptions | 格式、尺寸、JPEG 品質、背景色、輸出 alpha 政策 |

參數單位：
- threshold：線性 RGB 亮度的 0–1 門檻。
- softKnee：門檻附近的柔和過渡寬度；定義需與 shader 一致。
- radiusPx：以原圖像素表示的效果尺度，不是畫面上的 CSS 像素。
- intensity：非負光效倍率；0 必須輸出無光效的原圖。
- exposureEv：光效乘以 2 的 EV 次方。
- colorize：可選的目標色與混合量，禁止不明確的色彩空間運算。

每次工作取得不可變參數快照。新預覽取代舊預覽，過期結果不得覆蓋目前畫面。
復原／重做僅紀錄使用者操作，不把每一個 GPU frame 寫入歷史。

## 5. 色彩與透明度政策

1. MVP 接受解碼為標準 sRGB 的 8-bit JPEG／PNG。
2. 解碼器需明確正規化色彩與方向；不能只假設嵌入的 ICC 已被正確處理。
3. 若無法確認寬色域或特殊描述檔可正確轉換，阻擋並提示先轉為 sRGB。
4. GPU 輸入由 sRGB 轉線性 RGB；亮度與光效在線性空間運算。
5. 中間結果使用浮點格式；輸出回 sRGB 並量化為 8-bit。
6. 首版不宣稱保留 ICC、EXIF 或其他來源中繼資料；畫面需說明。
7. GPU 內採預乘 alpha；合成、遮罩與編碼前的反預乘使用一致規則。
8. alpha 為零的 RGB 不得產生光源，避免透明邊緣雜色。

PNG 匯出採「保留來源 alpha」或「以指定背景合成」的明確設定。
保留來源 alpha 時，光效受來源透明度範圍限制；跨透明區的獨立光暈 alpha 重建屬後續功能。
JPEG 必須先合成背景。首版不提供 glow-only 透明匯出，避免以錯誤 alpha 表達加法光效。

## 6. Bloom 渲染流程

1. 解碼並正規化影像、方向及色彩。
2. 將 sRGB 轉線性 RGB，取得預乘 alpha 的來源紋理。
3. 計算線性亮度並以 threshold／softKnee 擷取亮部。
4. 將原圖座標的遮罩套用在光源擷取階段。
5. 建立降採樣金字塔，各層使用可分離的有限範圍模糊。
6. 依明確權重上採樣及合併，形成核心與外圍光暈。
7. 調整光效強度、曝光與染色。
8. 在線性 RGB 中將光效加入原圖，依輸出 alpha 政策處理。
9. 回轉 sRGB，使用一致的高光裁切策略，顯示或編碼。

預覽與匯出共用同一引擎，不另寫一套近似 CSS 效果。
縮圖預覽因採樣順序可能與完整輸出有細微差異，需要定義比較容差。
首版先採明確裁切至可輸出範圍的政策；未實作 tone mapping 前不提供 HDR 宣稱。
Glare 預留獨立 pass 邊界，但首版不建立空白功能面板。

## 7. GPU 能力與大圖策略

啟動時檢查 WebGL 2、EXT_color_buffer_float、所需紋理格式、framebuffer 完整性與 MAX_TEXTURE_SIZE。
以 RGBA16F 作主要中間格式候選，實際能否渲染須測試；合成以 shader 讀取兩個輸入，不假設浮點硬體 blending 可用。

預覽長邊初始上限設為 2048 px，互動中可降至 1024 px；這是可調整的產品設定，不是實測效能承諾。
匯出以原圖尺寸進行，依 GPU 能力與記憶體預算選擇區塊尺寸。

分塊必須做到：
- 將每一層模糊核、降採樣及上採樣的支援範圍換算回原圖。
- 將累積支援範圍作為 overlap，不能只用單一 radiusPx 當邊界。
- 取樣使用全圖座標，保持金字塔對齊，僅輸出每塊中央有效範圍。
- 依序輸出橫列／條帶並對編碼器施加背壓。
- 若編碼器需持有完整輸出，事先計算記憶體並拒絕超出預算的工作。

例如 9504 × 6336 的單張 RGBA16F 紋理約需 459 MiB，多張來源、中間紋理、CPU 副本會迅速增加用量。
記憶體預算必須包含解碼影像、遮罩、金字塔、讀回緩衝區與編碼器，不能只考慮 GPU 貼圖。
Worker 不會自動降低記憶體需求。

## 8. 匯入與匯出生命週期

匯入：
1. UI 呼叫 openImage。
2. main 顯示對話框、驗證檔案簽章與大小，建立文件 ID。
3. 將受控資料交付 renderer，解碼後再次檢查尺寸與實際記憶體需求。
4. 建立縮圖、效果狀態及預覽；來源資料保持不變。

匯出：
1. UI 傳送參數快照與格式設定，main 顯示儲存對話框。
2. main 建立 export ID、暫存檔與工作通道。
3. export renderer 分塊渲染；encoder utility 編碼回傳位元組。
4. main 順序寫入目的資料夾的暫存檔。
5. 成功後依覆寫授權與平台能力完成最終替換；失敗時保留既有目的檔。
6. 取消、失敗及結束時清除暫存檔、GPU 資源與程序。

取消需協作地停止 GPU 區塊、編碼及寫入；UI 只在資源清理完成後顯示已取消。
遭遇 GPU context lost 時停止相關工作、釋放資源並提供重建預覽的明確狀態。

## 9. IPC 與儲存

preload API 包含 openImage、closeDocument、startExport、cancelExport、savePreset、loadPreset 及工作狀態訂閱。
每個 API 使用 shared/contracts 的型別與 shared/validation 的執行期驗證。
main 驗證 sender 所屬視窗、文件／工作擁有者與訊息長度。

來源路徑與輸出路徑留在 main；renderer 使用不透明 ID。
預設集及使用者設定寫入 app.getPath('userData') 下的專用目錄，採版本化 JSON。
不需要資料庫、登入或雲端同步。
MVP 的編輯工作階段僅存記憶體；關閉有未儲存變更時提供明確處理，完整專案檔留待後續。

## 10. 建置與驗證

預計定義的 npm scripts（初始化後才可執行）：
| 指令 | 用途 |
|---|---|
| npm run dev | 啟動 Angular 開發伺服器及 Electron，等待介面就緒 |
| npm run typecheck | Angular、Electron、shared 與 engine 型別檢查 |
| npm run lint | 靜態檢查 |
| npm test | 單元與演算法測試 |
| npm run test:e2e | Electron 工作流程測試 |
| npm run build | 編譯 renderer、export renderer、main、preload、utility |
| npm run dist:mac | 建置並產生 arm64 .app／.dmg |

Angular 產物路徑需在建置設定中明確指定；不得假設特定 builder 固定輸出檔名。
正式版以受控本機 app 協定載入 UI 與 shader，避免開發伺服器或錯誤的相對路徑依賴。
打包必須包含 GLSL、Worker、WASM／編碼器資源，並檢查 CSP 與載入位置。

驗證採合成影像、分塊對照及實機流程測試。
效能紀錄包含硬體、Electron 版本、圖片尺寸、半徑、預覽解析度、耗時與峰值記憶體。
先以原型驗證色彩解碼、分塊無接縫與串流編碼，再擴充完整介面。
公開發布另行配置 Developer ID 簽署與 Apple 公證；產生 DMG 本身不代表通過兩者。

## 11. 後續階段

- 第二階段：Glare、更多光效預設與透明光效匯出。
- 第三階段：16-bit TIFF、ICC 色彩管理、RAW 解碼及更高動態範圍。
- 第四階段：批次工作、多效果堆疊、專案檔、Intel 版本與自動更新。

## 12. 官方參考

- Electron 程序模型：https://www.electronjs.org/docs/latest/tutorial/process-model
- Electron Context Isolation：https://www.electronjs.org/docs/latest/tutorial/context-isolation/
- WebGL 浮點渲染：https://developer.mozilla.org/en-US/docs/Web/API/EXT_color_buffer_float
- electron-builder macOS：https://www.electron.build/mac
- Oniric 功能參考：https://compositenation.com/plugins/oniric/documentation
