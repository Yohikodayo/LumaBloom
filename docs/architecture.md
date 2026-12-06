# LumaBloom 技術架構

## 1. 目標與範圍

建立 macOS 獨立影像光效編輯器，透過 Angular 操作、Electron 桌面整合與 WebGL 2 運算提供非破壞式 Bloom。
首版支援 Apple Silicon、JPEG／PNG、單一文件、可新增的獨立光效圖層與逐層筆刷遮罩。
不依賴 Photoshop，不承諾重現 Oniric 的專有演算法或相同畫質。

本文描述已實作的 MVP 架構及後續擴充邊界。Angular 編輯器、文件／預設集、分塊匯出及串流編碼已串接；完整 Electron 流程與 DMG 交付仍有環境阻礙，不宣告第一階段完成。最新證據見 [驗收紀錄](validation/phase-1-acceptance.md)。
技術基準與交付規範見 AGENTS.md，完整路徑規劃見 file-structure.md。

## 2. 技術決策

| 層級 | 技術 | 決策原因 |
|---|---|---|
| 介面 | Angular 21、Standalone、Signals、SCSS | 管理編輯狀態、參數面板及互動 |
| 非同步工作 | RxJS 與具工作 ID 的任務協定 | 管理節流、取消、進度與過期結果 |
| 桌面整合 | Electron main、preload、IPC | 檔案對話框、視窗與應用程式生命週期 |
| 影像引擎 | TypeScript、WebGL 2、GLSL ES 3.00 | GPU 多次渲染與浮點運算 |
| CPU 支援 | Web Worker | 遮罩處理與可轉移的 CPU 工作 |
| 匯出編碼 | Electron utility process、第一方 TypeScript 串流編碼器 | 隔離高成本 PNG／JPEG 編碼 |
| 打包 | electron-builder | 產生 macOS .app 與 .dmg |

版本固定於 package.json／package-lock.json：Angular 21、Electron 45.6.1、electron-builder 26.18.0。PNG 使用平台 CompressionStream，JPEG 為第一方 baseline JFIF 4:4:4；無第三方執行時編碼器或 WASM 資源。品質、限制與預算見 color-policy.md。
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

預覽 WebGL context 由 PreviewService 的 OffscreenCanvas 持有；顯示元件只操作 Canvas 2D 與座標。遮罩由獨立 Worker 光柵化，過期工作可終止 Worker；控制元件不持有 GPU 資源。
主編輯器採左側影像顯示、右側參數設定的雙欄配置，上方工具列承載文件操作。右側面板獨立垂直捲動，左側彈性占用剩餘寬度；主視窗依實際控制項設定最小尺寸，維持左右配置。畫布容器尺寸變更時更新顯示 viewport 與座標轉換，不修改原圖尺度的效果參數或遮罩座標。
獨立匯出 renderer 避免長時間匯出阻塞 UI，但仍共用系統 GPU 與記憶體，不能保證完全沒有資源競爭。
大量資料用受控 MessagePort／可轉移 ArrayBuffer 傳遞，避免經 contextBridge 或 JSON 重複複製。
由 main 建立及綁定工作專屬通道；完成或取消時關閉通道。

## 4. 資料模型

| 模型 | 主要內容 |
|---|---|
| SourceDocument | 文件 ID、尺寸、原始格式、透明度、來源色彩資訊、解碼狀態 |
| EffectParameters | schemaVersion、threshold、softKnee、radiusPx、intensity、exposureEv、colorize |
| MaskDocument | 原圖尺寸、遮罩筆畫／快照、座標版本 |
| GlowLayer | ID、名稱、啟用狀態、獨立 EffectParameters 與 MaskDocument |
| EditSession | 文件 ID、有序圖層集合、選取 ID、復原重做堆疊、dirty 狀態 |
| Preset | 格式版本、名稱、效果參數；不含原圖路徑與遮罩 |
| RenderRequest | 工作 ID、狀態版本、目的、輸出尺寸、參數快照、遮罩版本 |
| ExportOptions | 格式、原圖尺寸、JPEG 品質（100／75／50）、背景色、輸出 alpha 政策；PNG 固定無損，不使用品質百分比 |

參數單位：
- threshold：線性 RGB 亮度的 0–1 門檻。
- softKnee：門檻附近的柔和過渡寬度；定義需與 shader 一致。
- radiusPx：以原圖像素表示的效果尺度，不是畫面上的 CSS 像素。
- intensity：非負光效倍率；0 必須輸出無光效的原圖。
- exposureEv：光效乘以 2 的 EV 次方。
- colorize：可選的目標色與混合量，禁止不明確的色彩空間運算。

每次工作取得不可變參數快照。新預覽取代舊預覽，過期結果不得覆蓋目前畫面。
復原／重做僅紀錄使用者操作，不把每一個 GPU frame 寫入歷史。

檢視狀態獨立保存 `previewMode`（`effect`／`original`／`compare`）、縮放、平移及 `comparePosition`（畫布寬度的 0–1，預設 0.5）。預設使用效果模式；切換模式不進入編輯歷史、不影響 dirty 狀態，也不存入 Preset 或 RenderRequest 的效果參數。
原圖與效果共用方向、色彩正規化及視角轉換；比對以同一畫布的裁切區域顯示左側原圖與右側效果，避免兩側縮放不同。原圖與比對模式暫時隱藏診斷疊色；分隔線互動與筆刷輸入分流。
匯出始終使用最新效果參數快照與完整影像，不取畫面截圖，不包含檢視模式、分隔線、文字或診斷疊色。

## 5. 色彩與透明度政策

1. MVP 接受解碼為標準 sRGB 的 8-bit JPEG／PNG。
2. 解碼器正規化方向，驗證常見 RGB matrix/TRC ICC v2／v4，保留原始描述檔交給 Chromium 轉換，以 sRGB Canvas 讀回。PNG iCCP 解壓納入工作預算，JPEG APP2 驗證分段完整性。
3. CMYK、GRAY ICC、LUT-only／特殊描述檔與損壞結構仍拒絕；支援常見寬色域 RGB 匯入不代表完整 ICC 編輯、軟打樣或保留輸出描述檔。
4. GPU 輸入由 sRGB 轉線性 RGB；亮度與光效在線性空間運算。
5. 中間結果使用浮點格式；輸出回 sRGB 並量化為 8-bit。
6. 首版不宣稱保留 ICC、EXIF 或其他來源中繼資料；畫面需說明。
7. GPU 內採預乘 alpha；合成、遮罩與編碼前的反預乘使用一致規則。
8. alpha 為零的 RGB 不得產生光源，避免透明邊緣雜色。

PNG 匯出採「保留來源 alpha」或「以指定背景合成」的明確設定。
保留來源 alpha 時，光效受來源透明度範圍限制；跨透明區的獨立光暈 alpha 重建屬後續功能。
JPEG 必須先合成背景。首版不提供 glow-only 透明匯出，避免以錯誤 alpha 表達加法光效。

匯出介面提供 JPEG／PNG 格式選擇。JPEG 品質預設為 100%、75%、50%，100% 仍屬有損壓縮，不代表無壓縮；實作時明定各數值與所選編碼器品質參數的映射。
PNG 使用無損壓縮，介面顯示「無損」，不使用 JPEG 品質百分比。品質百分比不代表檔案大小比例，亦不改變原圖輸出尺寸；首版不提供未壓縮輸出格式。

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

匯入不設定固定檔案位元組數、寬高或總像素上限。檔案大小與尺寸檢查用於格式有效性、整數安全與資源估算，不作為產品配額。
優先以縮圖、分塊與資源調度處理大圖；GPU 單張貼圖上限不等於原圖解析度上限。解碼器或實際記憶體不足仍可能使匯入失敗，須回報具體原因，不宣稱可處理無限尺寸圖片。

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
2. main 顯示對話框、驗證檔案簽章與檔案完整性、取得大小供資源估算，建立文件 ID；不設定固定匯入大小上限。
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

## 10. 建置、驗證與現況

`npm run build` 產生 `dist/renderer/`（Angular、遮罩 Worker、`export/index.html`／`export/main.js`）及 `dist/electron/`（main、preload、export-preload、encoder 四份 CommonJS）。shader 隨 TypeScript 模組打包，不另載入 GLSL；無 WASM。正式 Angular 關閉 critical CSS 內嵌，使用 CSP 樣式 nonce。

`window.desktop` 暴露 12 個明確方法：環境資訊、文件開啟／傳輸／關閉、dirty 狀態、預設集列出／儲存／刪除、匯出／取消及兩種事件訂閱。main 僅接受所屬視窗、主 frame 與精確入口 URL；參數、回應及擁有者均驗證，不暴露路徑或任意通道。

文件由私有 FileHandle 持有；每次讀取前後檢查來源尺寸與修改時間。MessagePort 逐筆傳輸不超過 1 MiB，每筆等待序號確認。來源讀取錯誤不修改原檔。

ExportCoordinator 建立受 sandbox 保護的隱藏視窗、encoder utility 與三組工作通道。GPU 以中央寬 1024／高 128 像素頻帶調度，完整濾鏡 overlap 由 tile planner 計算；讀回後只組合全寬 128 列，逐列傳給 utility。main 不進行像素迴圈，只接收編碼位元組並寫入 AtomicOutput。取消關閉通道、銷毀隱藏視窗、終止 utility 並等待結束；清理失敗另行回報，不偽稱已乾淨取消。

預覽互動時最大邊 1024，停止後 2048，另依資源預算縮小；35 ms 調度與狀態版本避免舊結果覆寫。歷史預算至多 64 MiB 且受工作預算限制；預設集以版本化 JSON 原子寫入 userData。檢視模式、縮放與比對線不進入效果快照。

`npm run pack:mac` 使用已安裝的 Electron，封裝 arm64 `.app` 並 ad-hoc 簽署。`scripts/check-package.mjs` 驗證 codesign、入口、Worker、兩份 preload、utility 與匯出資源，拒絕測試、node_modules 或機密檔案混入。`npm run dist:mac` 另建立 DMG。

發行採直接散布，由使用者自行安裝；不以 App Store 審核、Developer ID 或 Apple 公證作為發布條件。維持 ad-hoc 簽章及資源完整性檢查，實際下載產物須驗證首次允許、離線啟動與輸出，安裝說明記錄於 README 與 release.md。

93 項單元／協定測試與 50 項瀏覽器 GPU／codec 檢查通過；桌面啟動及打包版工作流程受 macOS 初始化失敗阻擋，DMG 受磁碟映像服務阻擋。效能與峰值記憶體不以合成 harness 總耗時替代。詳細結果見 [驗收](validation/phase-1-acceptance.md)、[效能](performance.md)及[發布](release.md)。

## 11. 擴充架構

開發階段與進度統一記錄於 [ROADMAP.md](./ROADMAP.md)，進階功能行為見 [features.md](./features.md#8-進階功能行為)。

加入進階光效時擴充版本化 EffectParameters 與 Preset，納入模式及進階參數，定義舊預設的升級與不相容版本處理；MVP 不預先建立未使用的參數或 pass。
霧化、色散與方向性濾鏡必須同步更新完整濾鏡支援範圍及分塊 overlap 計算。HSV 僅用於 sRGB 目標色的編輯，實際光效混合保持在線性 RGB。
加入多圖層時以有序圖層集合擴充 EditSession，每層持有 ID、名稱、啟用狀態、效果參數與獨立遮罩；各層從同一原圖擷取光源，線性相加光效後統一處理輸出，不以逐層回授產生效果。渲染快照、歷史、記憶體預算與專案檔須同步擴充。

遮色片的操作行為見 features.md 第 4 節。進階 MaskDocument 使用版本化、有序子範圍，保存工具種類、增加／減去／交集運算、原圖座標、羽化及取樣參數；反轉作用於組合後結果。筆刷快照與漸層／範圍參數是可重新編輯的來源，預覽點陣是可丟棄的衍生快取。
遮色片權重為 0–1，未套用遮色片等同全 1，空白選取等同全 0；各組合運算與筆刷累積的公式須於進階功能實作前固定。亮度／顏色範圍取樣來自正規化原圖，不取光效合成或診斷疊色；透明像素不成為光源。GPU 預覽與分塊輸出共用像素化規則，羽化濾鏡納入 overlap，禁止每個區塊自行正規化範圍造成接縫。
多層遮色片局部調整與光效圖層一對一，各層持有自己的 MaskDocument，子範圍只組合該層選取。複製後的可變資料與 ID 必須獨立；匯出快照包含所有啟用層的遮色片版本，不受目前選取層影響。快取、歷史及全解析度遮色片須計入記憶體預算，依需求產生區塊，避免每層常駐全尺寸 GPU 貼圖。

## 12. 官方參考

- Electron 程序模型：https://www.electronjs.org/docs/latest/tutorial/process-model
- Electron Context Isolation：https://www.electronjs.org/docs/latest/tutorial/context-isolation/
- WebGL 浮點渲染：https://developer.mozilla.org/en-US/docs/Web/API/EXT_color_buffer_float
- electron-builder macOS：https://www.electron.build/mac
- Oniric 功能參考：https://compositenation.com/plugins/oniric/documentation

### 匯出失敗修正（2026-12-05）

匯出預算改由 `exportBudgets` 統一計算：先扣除來源 `3×encodedBytes+8×pixels`、128 列頻帶及在途列副本、格式專屬編碼器需求，再取剩餘預算的一半供分塊渲染。main 與 export renderer 使用同一計算；utility 僅取得編碼器需求預算。移除固定 `budget/4` 導致大圖誤拒絕的判斷。

renderer 與 utility 只回傳白名單錯誤代碼，main 將其轉成「階段＋代碼＋處理方式」。檔案權限、磁碟已滿、來源變更、GPU、資源不足及未知錯誤不再全部顯示相同訊息；未知例外與完整路徑不回顯。失敗後仍先關閉程序／通道並清理暫存，再回報最終狀態。

跨程序二進位驗證使用 Node 原生 `isArrayBuffer`，避免 `instanceof` 因 V8 context 不同誤拒絕合法列或輸出。engine 保持無 Node 依賴，Node 型別判斷僅位於 utility／main。PNG 來源列的 producer 錯誤保留給 utility 的白名單轉換，不再一律覆蓋為 `ENCODE_FAILED`。

### 參考版面與檢視單位

右側 360 px 藍灰卡片分組、固定標題／匯出入口；控制強度以百分比顯示，倍率模型不變。半徑可在原圖 px／短邊百分比切換，半徑範圍為 0–8192 原圖 px，仍依可用資源調度；單位是檢視狀態，不寫入歷史／preset／匯出。HSV 編輯寫回既有 colorize.rgb，沿用所有預覽與匯出路徑，不需效果格式升版。參考及尚未實作項目見 [glow-reference.md](glow-reference.md)。

### 進階光效實作

EffectParameters v1 以可選且嚴格驗證的 advanced 區塊擴充；舊預設缺少該區塊時使用零霧化／零色散的漫射基準。mode、hazeAmount、dispersionAmount、rotationDeg、streakDetail 會進入同一不可變快照、歷史、預設與匯出；改模式不丟棄旋轉／細節。

`bloomGeometry` 選擇二次方降採樣，確保最大通道半核≤32；大半徑不改為稀疏跳點取樣。三個漫射層在 a／2a／4a，霧化另用 8a，色散分別改變 RGB Gaussian 的尺度。條紋使用旋轉主核與窄垂直核；雙線性取樣與最粗層全圖格線納入 overlap。完整公式見 color-policy.md。

畫布只發出原圖座標，`sampleSourceColor` 在 DecodedImage 原圖來源讀 1×1 像素，拒絕越界及透明隱藏色，不取預覽／效果／遮罩。結果更新 HSV 與著色並計為一次歷史，文件被替換時丟棄過期結果。

## 光效圖層合成

右側最上方提供圖層新增、移除、選取與啟停。1–32 層，最多合計 100,000 遮罩點；最後一層不可移除，可全部停用。選取不改 dirty、不新增歷史，效果與結構操作保存整份圖層歷史。預設集與重設只影響選取層參數。

各啟用層從同一原圖執行 GPU 亮部擷取、模糊、染色與曝光，輸出未編碼的線性光。引擎逐層只讀取有效中心的浮點結果至 Float32 累加器，最後一次 GPU 合成原圖並轉為 8-bit sRGB；不讀取前層成品作為光源。這會增加逐層讀回成本，尚未量測實際大照片多層延遲。

預覽按層光柵化遮罩；匯出按 tile 裁切各層遮罩。overlap 使用全部啟用層支援範圍的聯集，網格取最大二次方。工作區按重疊輸入與有效中心分離估算，參見色彩政策。大半徑擷取後提早刪除來源、線性化貼圖及不再使用的金字塔層與 framebuffer，來源解碼另計。ExportRequest 可選 layers 保持舊單層請求相容；新介面一律傳送完整圖層快照，停用層不參與運算。

## 多層低記憶體匯出（2026-12-06）

一般 overlap 無法容納時，改由 streamed-renderer 採有限高度的全寬 Float32 頻帶，逐層累加。各層的局部 overlap 各自計算，不按所有圖層最大半徑與遮罩數同時配置。中小半徑優先局部運算；寬光暈逐塊擷取亮部並建立全圖對齊的低解析度金字塔，保留原有各尺度、半精度中間值、旋轉／霧化／色散與插值相位。

低解析度場使用有界快取；容量不足便釋放最久未使用的其他圖層，後續頻帶需要時重算。不再要求所有圖層的場與多份 GPU 副本同時常駐。預算包括頻帶、常駐場、建立金字塔峰值、上傳、有效區讀回與合成。快取不足可能增加匯出耗時，不改變輸出解析度、半徑或圖層內容。來源解碼與編碼器預算仍另計，真正無法容納單層最小工作集時明確失敗。

TileRowWriter 為正式 renderer 與成品驗證共用的區塊至逐列組裝器，驗證覆蓋順序、末塊／末頻帶與列長；未完成的影像不能送出成功結束。列資料跨 MessagePortMain 採結構化複製並保留 ack 背壓，避免移轉造成 INVALID_ROW。錯誤附上固定工作階段與有界數值預算，不包含來源路徑。
