# 第一階段整合驗收紀錄

日期：2026-12-05，Asia/Taipei。狀態：功能已實作，整體桌面驗收與 DMG 交付未完成。舊的 foundation／engine-prototype 文件保留當時結果，以本文件為最新狀態。

## 最後修改與重測

- 數值輸入失焦亦提交一次歷史，避免輸入後直接復原失效。
- `snapshotEffects` 固定欄位順序，避免相同數值因 JSON 欄位順序造成誤判 dirty；對應回歸測試已加入。
- 合成來源產生器與 GPU harness 移至 development-tools，正式替換檔移除開發驗證依賴。
- 根元件與畫布使用同目錄外部 HTML／SCSS；文件解碼由 DocumentService 處理。
- Electron 更新為 45.6.1，electron-builder 26.18.0、Playwright Core 1.65.2；固定鎖定檔。封裝直接使用已安裝的 Electron，避免重複下載及不可寫的全域快取。
- 初次封裝使用 identity=null，繼承的 Electron 資源簽章無效。已改為 ad-hoc 簽章，重新封裝後 `codesign --verify --deep --strict` 通過；這不代表 Developer ID 或 Apple 公證。
- 新增 `test:workflow`／`test:packaged`，隔離測試設定、合成來源及目的地，只替換原生對話框選擇結果；測試封鎖 HTTP／HTTPS，保留實際 IPC／GPU／utility／磁碟流程。

## 可重現檢查

| 檢查 | 結果 | 範圍與限制 |
|---|---|---|
| `npm run typecheck` | 通過 | Angular 嚴格模板、Electron、Worker、shared、engine、測試 |
| `npm run lint` | 通過 | 含 engine／shared 匯入邊界與新流程測試檔 |
| `npm test` | 17 檔、71 項通過 | 非真實桌面 GUI 測試 |
| `npm run build` | 通過 | Angular 初始 196.35 kB；Worker 3.83 kB；兩份 preload／main／utility 與 export renderer |
| `npm run pack:mac` | 通過 | arm64 `.app`、ad-hoc 簽章 |
| `node scripts/check-package.mjs` | 通過 | 資源完整、無測試／依賴樹混入、入口 CSP 形態及深層簽章 |
| `npm run test:e2e` | 未通過 | Electron 45.6.1 在應用初始化 SIGABRT，尚未進入驗收腳本 |
| `npm run test:workflow` | 未通過 | Playwright `Process failed to launch!`，未執行工作流程斷言 |
| `npm run test:packaged` | 未通過 | Playwright `Process failed to launch!`，沒有工作流程斷言通過的證據 |
| DMG 建置 | 未通過 | electron-builder 呼叫 hdiutil，回報 `create failed - Device not configured` |

71 項涵蓋色彩／參數／透明度、mask 座標／歷史、分塊／背壓／取消、來源結構／解碼資源、IPC 來源／主 frame／擁有者／錯誤型別／超量／未知 ID、FileHandle 來源變更、原子寫入成功／取消／清理失敗、預設集持久化／損壞、真實 utility 入口與 PNG／JPEG 編碼協定。utility 的 Node 測試使用模擬父通道，不能替代 Electron utility process 的完整驗收。

## 真實瀏覽器 GPU 與 codec

透過使用者啟動的 `http://127.0.0.1:4200/` 執行，28 項檢查通過。測試使用獨立 Float64 CPU 參考；CPU 參考不隨正式產品封裝，不作 fallback。

| 比較 | 容差 | 實際結果（8-bit 通道單位） |
|---|---|---|
| 黑底亮點、漸層、透明、跨分塊亮源：GPU／CPU | max≤3、RMSE≤0.75 | max≤1、RMSE≤0.088 |
| 四種來源 GPU 分塊／整張 | max≤1、RMSE≤0.1 | 全部 max=0、RMSE=0 |
| 半尺寸漸層預覽／縮小輸出 | max≤12、RMSE≤3 | max=1、RMSE=0.3186887 |
| 遮罩／染色／背景合成 GPU／CPU | max≤3、RMSE≤0.75 | max=1、RMSE≈0.0486 |
| 強度 0、半徑 0 | 定義的精確基準 | 通過 |
| PNG 瀏覽器解碼往返 | 完全相同 | 通過 |
| JPEG 100／75／50 瀏覽器解碼 | 各品質 max≤12、RMSE≤4 | max=0／2／4；RMSE=0／0.83205／1.82925 |
| EXIF 方向 1–8 實際像素 | 完全相同 | 通過 |
| 取消、dispose 與資源生命週期 | 中止且拒絕已釋放引擎 | 通過 |

JPEG 數字僅代表固定合成來源，不能泛化為任意照片壓縮誤差。硬體與效能限制見 [performance.md](../performance.md)。

瀏覽器以合成 640×480 來源驗證：強度 1→2、復原→1、重做→2；縮放 100.84%→126.05%；切換模式保留視角；比對 Home 可到 0%；擦除新增一筆、復原移除。此來源未取得本機檔案與儲存目的地授權，不宣稱已驗證原生匯入／成品輸出。

## 尚未通過的驗收

1. 在可啟動 Electron 的桌面環境執行 `npm run test:e2e`、`npm run test:workflow`，確認四種輸出、既有成品保護、取消及寫入失敗清理。
2. 執行 `npm run pack:mac`、`npm run test:packaged`；實際操作原生選檔／儲存、筆刷、預設集跨啟動、關閉／換圖的取消／先匯出／捨棄，並確認離線結果。
3. 記錄照片尺寸、半徑、預覽尺寸、預覽延遲、各格式匯出時間及整體峰值記憶體。
4. 在可使用磁碟映像服務的環境執行 `npm run dist:mac`，掛載、複製至 Applications 並啟動最終 DMG 內容重測。

權限提升已被自動核准機制拒絕，政策禁止 sandbox approval。未改用其他介面繞過限制，也未把啟動失敗測試標為通過。沒有對外發布、建立 Git tag 或提交此次變更。

## RGB ICC 匯入修正

2026-12-05：取消一律拒絕 ICC 的舊政策。新增 JPEG APP2 分段重組及 PNG iCCP 有界解壓，驗證 RGB matrix/TRC v2／v4 的 header、矩陣、TRC 與標籤界限；有效 ICC 優先於 EXIF 未校準及 PNG 輔助色彩標記。原始資料保留給 Chromium 色彩管理，以 sRGB Canvas 讀回，預覽及匯出皆使用 decodeImage。

新增 7 項回歸測試，總計 17 檔／71 項通過；型別、ESLint 與正式建置通過。系統 sRGB、AdobeRGB1998、Display P3 描述檔的結構檢查通過，未將作業系統檔案複製進專案。

以自行生成的線性 RGB ICC 嵌入 PNG／JPEG，在真實瀏覽器將 `[128,64,32]` 轉為預期 sRGB `[188,137,99]`，可辨識描述檔被忽略的退化：PNG max=0／RMSE=0；JPEG max=1／RMSE=0.5；門檻 max≤3／RMSE≤2。完整 harness 共 28 項通過、約 736.3 ms。這驗證實際像素轉換，不只是解碼成功。

範圍限常見 RGB matrix/TRC；GRAY ICC、CMYK、LUT-only、HDR 及完整 ICC 工作流程仍不宣稱支援。使用 `npm run dev` 需重新啟動以更新獨立匯出 renderer，舊 `.app`／ZIP 在重新封裝前不含本次修改。

## 使用者確認匯入後的第一階段複核

2026-12-05 17:42（Asia/Taipei）：使用者確認「照片可以匯入了」。這是使用者手動流程的確認，未假定已測完所有來源、匯出格式或最終安裝產物。

再次執行型別檢查、ESLint、17 檔／71 項測試及正式建置，全部通過。另執行 `node --test tests/e2e/desktop.test.mjs tests/e2e/workflow.test.mjs`，兩項測試皆在代理環境啟動階段失敗（SIGABRT／Process failed to launch），尚未執行其工作流程斷言。不得把此結果推論成使用者手動流程也失敗。

| 第一階段範圍 | 複核結果 |
|---|---|
| 原生照片匯入、RGB ICC | 使用者確認匯入；格式／方向／ICC 數值檢查通過 |
| Bloom、檢視模式、遮罩、歷史 | 已實作；已有數值／瀏覽器驗證，完整原生操作驗收仍未齊全 |
| PNG、JPEG 100／75／50 完整解析度輸出 | 管線與 codec 已實作；須驗證原生儲存、尺寸、透明度／背景、遮罩及成品像素 |
| 取消、失敗與既有檔案保護 | 檔案／協定測試通過；完整 renderer→utility→main 清理流程仍待桌面實測 |
| 預設集、換圖／離開前提示 | 已實作；刪除確認、跨啟動保存與取消／先匯出／捨棄分支待完整實測 |
| GPU context lost／重建 | 引擎有失效狀態及 UI 重建入口；真實中斷後恢復尚未驗收 |
| 預覽延遲、匯出耗時、整體峰值記憶體 | 尚缺實測，harness 合計不能替代 |
| 最終 app／DMG、離線與首次安裝 | 舊 app／ZIP 不含 ICC 更新；DMG 先前建立失敗，最終產物尚未通過安裝與離線輸出 |

結論：第一階段尚未全部完成。剩餘項目主要為整合／交付驗收；沒有將「程式存在」當成「流程通過」。依使用者的直接散布政策，Apple 公證／Developer ID 不列為未完成阻礙。本次未修改功能程式碼，未重新嘗試已知受環境限制的 DMG 建立，未提交 Git。

## 匯出失敗診斷與預算修正

2026-12-05 18:12（Asia/Taipei）：使用者回報「匯出失敗，既有成品未被替換」。舊程式吞掉實際錯誤，無法從該訊息確定這次失敗的根因。

程式檢查確認一項可重現缺陷：舊匯出固定配置總預算四分之一供渲染，再加上完整來源及頻帶，可能誤拒絕已能解碼的大圖。新增統一 `exportBudgets`，按扣除來源／頻帶／編碼器後的剩餘量配置渲染，main 與 renderer 共用；沒有移除資源不足或 GPU 上限檢查。

同步保留 renderer／utility 的白名單錯誤代碼，UI 區分資源不足、GPU、來源變更、編碼及磁碟錯誤。錯誤不包含圖片、原生堆疊或完整路徑；取消與原子替換政策不變。

新增 6 項測試：61 MP 預算誤拒絕、格式專屬需求、真實資源不足、錯誤敏感資料隔離，以及實際 ExportCoordinator 在模擬 renderer／utility 失敗時回報正確代碼、保留既有目的檔、清除暫存。總計 19 檔／77 項通過，型別、ESLint 及正式建置通過。

尚未在代理環境完成真實 Electron 匯出，不能將預算缺陷斷言為使用者本次失敗的唯一原因，也未將第一階段匯出驗收勾選完成。需重新啟動 `npm run dev`，更新 main／preload／獨立匯出 renderer；舊 app／ZIP 尚未包含本次修正。

## 編碼 ENCODE_FAILED 的跨 V8 context 修正

2026-12-05 18:18（Asia/Taipei）：使用者回報編碼階段 `ENCODE_FAILED`。新增跨 V8 context 的合法 ArrayBuffer fixture，直接執行原 utility 入口，在修正前重現相同 `ENCODE_FAILED`，修正後 PNG 與 JPEG 均完成編碼。這是已重現缺陷的證據，尚未取代使用者照片的完整桌面匯出驗收。

utility 原本用 `instanceof ArrayBuffer` 檢查來自其他 context 的列資料，會誤判合法資料。改用 Node 原生 `node:util/types.isArrayBuffer` 檢查真實 binary brand，再以本 context 的 Uint8Array 取用；main 接收編碼結果也採相同判斷。SharedArrayBuffer、typed array、偽造 Symbol.toStringTag 與錯誤長度仍拒絕，沒有以放寬資料驗證處理。

PNG 原本將來源列通道錯誤改寫為 `ENCODE_FAILED`；現在保留 producer 錯誤，由 utility 白名單轉成安全代碼，錯誤列可明確回報 `INVALID_ROW`，不回顯原生堆疊或路徑。

新增／擴充 5 項測試後，總計 19 檔／82 項通過；型別、ESLint、正式建置通過。另以 Electron 45.6.1 內建 Node 24.23.0（ELECTRON_RUN_AS_NODE=1）執行 encoder-protocol 與 export-coordinator 測試，2 檔／9 項通過。此執行方式不建立 GUI，也不是實際 utilityProcess 與 GPU 匯出的替代驗收。

重測指令：

```sh
ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/Electron.app/Contents/MacOS/Electron node_modules/vitest/vitest.mjs run tests/unit/encoder-protocol.test.ts tests/unit/export-coordinator.test.ts
```

需要停止後重新執行 `npm run dev` 載入新的 main／utility。舊 app／ZIP 尚未重新打包，不含此次修正；第一階段完整匯出驗收維持待完成。

## 光感參考與操作介面調整

2026-12-05：依使用者提供的畫面調整右側卡片分組、百分比強度、原圖短邊半徑比例／px 切換、HSV 與著色開關，匯出入口移至右側底部。模型維持 v1，沿用同一預覽／匯出；沒有宣告已重現參考軟體畫質。

新增 4 項控制值測試，總計 20 檔／86 項通過；型別、ESLint 及正式建置通過。瀏覽器 640×480 合成來源驗證強度 28%、半徑 20%↔96 px，以及 H=200°／S=80%／V=100% 對應 #33bbff，截圖確認右側分組、固定標題及匯出入口可見。相關規格與尚待完成的引擎範圍見 [光感參考](../glow-reference.md)。

## 大範圍漫射、條紋、霧化、色散與原圖取色

2026-12-05：依使用者指定的參考方向擴充真實引擎，非只加入控制項。

- 半徑範圍 0–8192 原圖 px；自適應二次方降採樣，最大通道工作半核≤32。3453×3456 的短邊 20%（690.6 px）已在支援範圍。
- 漫射採 a／2a／4a 三尺度；霧化額外加入 8a 層，色散改變光效通道核尺度；條紋採旋轉主核與細垂直核，0°／90° 方向驗證通過。
- effect v1 新增精確驗證的可選 advanced 區塊，舊七欄預設不變；新預設完整保存進階設定。新增兩個內建光效預設。
- 取色從 DecodedImage 原圖讀 1×1 像素，畫布只送原圖座標。拒絕越界／透明隱藏色，取色與啟用著色合為一次復原；支援 Esc 取消。
- 匯出頻帶改為 1024×128，減少大 overlap 的重複計算，頻帶與在途列納入預算；JPEG utility 內部仍以八列編碼。

| 檢查 | 最終結果 |
|---|---|
| 型別／ESLint／單元與協定 | 通過，21 檔／93 項 |
| 既有與進階 GPU／codec harness | 50 項全部通過，約 1665.4 ms |
| 進階 GPU／獨立 Float64 | max≤1、RMSE≤0.149，容差 max≤3／RMSE≤0.75 |
| 進階分塊／整張，含遮罩／透明／背景／染色 | max=0、RMSE=0，容差 max≤1／RMSE≤0.1 |
| 160／690 px、漫射／條紋、半尺寸預覽／縮小輸出 | max=1、RMSE≤0.313，容差 max≤12／RMSE≤3 |
| 零進階設定／舊基準 | max=0、RMSE=0 |
| 條紋旋轉、色散造成通道擴散差異、霧化增加低頻光效 | 通過 |
| 預設舊新共存、跨實例保存、拒絕額外／越界欄位 | 通過 |
| 來源取色與介面復原 | 通過；瀏覽器已測條紋 35°、霧化 40%、色散 50%，取色後一次復原恢復原目標色與著色狀態 |
| 正式建置及 arm64 app 封裝 | 通過，最新 app 含本次修改，ad-hoc 簽章／封裝檢查通過 |

完整原生桌面成品輸出、最終 DMG 安裝及實際照片效能仍待驗收；此處不宣告第一階段或整個第二階段全部完成。沒有原始參考照片可供同源前後比較，故不宣稱像素／畫質與參考軟體完全相同。具體參數語意見 [色彩政策](../color-policy.md)與[光感參考](../glow-reference.md)。

## 光效圖層補充驗收（2026-12-05）

- 型別檢查、ESLint、22 檔／98 項單元與協定測試、正式建置通過。
- 真實瀏覽器 GPU／codec harness 65 項通過，合計約 2428.1 ms（整組驗證耗時，不是預覽延遲）。新增三種來源的雙層 GPU／Float64、分塊／整張、順序交換、全部停用、單層／舊流程比對。
- 多層 GPU／Float64 max≤1、RMSE≤0.099；分塊／整張 max=0、RMSE=0；單層與舊流程 max≤1。
- 瀏覽器操作驗證：光效 1 強度 28%，新增光效 2 為 100%，往返選取各自保留；停用非選取層不改選取；移除、復原還原圖層與設定；光效 2 繪一筆，切到光效 1 無筆畫，再切回仍有一筆。
- 匯出管線已改傳完整圖層快照及逐 tile 遮罩，正式建置通過；目前原生桌面成功成品匯出與安裝驗收仍未通過，不能以瀏覽器檢查取代。

本次圖層版本已重新封裝 arm64 `.app`，ad-hoc 簽章與 PACKAGE_CHECK_PASSED 通過；ZIP 亦更新並通過解壓完整性檢查。DMG 與原生流程阻礙維持前述狀態。

## RESOURCE_BUDGET_EXCEEDED 匯出回歸修正（2026-12-05）

使用者回報解碼／渲染階段預算錯誤。重現兩個可修正的誤拒絕來源：以正方形邊長限制矩形頻帶，以及為完整 overlap 配置逐層浮點成品和累加。此錯誤不必然代表實體記憶體耗盡。

- 新增有界 outputRect：保留完整重疊區運算，只讀回有效中心，逐層累加與最後原圖合成亦只配置有效中心。
- 光效擷取後刪除來源／遮罩／線性化貼圖與 framebuffer，降採樣後刪除不再使用的前置金字塔層。
- 依實際矩形面積縮小有效中心，保留原圖解析度、半徑、霧化及線性光效合成。真正無法容納最小 overlap 時仍拒絕，不提高安全工作預算。
- 新增 3453×3456、690 px、霧化 40%、450,000,000 bytes 工作預算的規劃回歸；舊正方形方案拒絕，新方案完整覆蓋且每塊均符合預算。這是規劃測試，未宣稱該尺寸原生匯出已通過。
- 新增 4000×129 長條照片的矩形規劃回歸。
- 真實 GPU 新增 385×257、160 px、霧化／色散、5,000,000 bytes 工作預算的分塊合成，對照充足預算整張結果 max=0、RMSE=0。
- 67 項瀏覽器 GPU／codec 檢查全部通過，包含全部停用的低預算原圖一致性；單元／協定測試總計 22 檔／100 項通過。

錯誤文字改為「本次影像與光效範圍超過安全資源預算」，不再直接斷言實體記憶體不足。原生 Electron 匯出仍待使用者原始照片重測，不以規劃或瀏覽器驗證代替。

本次最終型別／ESLint／100 項測試、正式建置與 arm64 app 封裝通過；ad-hoc 簽章及封裝檢查 PACKAGE_CHECK_PASSED。ZIP 已更新並通過解壓完整性檢查。

## 多圖層匯出再次回歸（2026-12-06）

使用者仍回報 RESOURCE_BUDGET_EXCEEDED。先前的所有場同時常駐方案會隨圖層數增加而拒絕工作，本次改為逐層／逐頻帶累加與有界快取；快取不足重算，沒有把最大層數降低或默默停用圖層。

- 新增 32 層、18,000 bytes 的小型排程回歸：總場超出預算仍完成全幅覆蓋；可觀察快取逐出後重算，逐層來源索引保持獨立。
- GPU 比對包含三層不同半徑、著色、閾值與獨立遮罩，並測透明邊緣；串流與充足預算整張輸出誤差在 max≤1、RMSE≤0.1 的容差內。
- 5120×7680 合成來源，1484 px 霧化層＋690 px 層＋24 px 層，在 160,000,000 bytes 渲染工作預算內完整覆蓋；原先所有 overlap 聯集無法容納。此數字不含原始影像解碼、編碼器或整體應用程式記憶體。
- 擴充驗證將同一個大尺寸多層成品送入正式共用 TileRowWriter、PNG 與 JPEG 75% 編碼器，再交 Chromium 解碼核對完整尺寸。不是只驗證 planner 或回傳像素數。
- 2026-12-05 曾在已開啟的 Electron 視窗，以實際 3453×3456 照片與三層光效完成原生 PNG 匯出；移除列 ArrayBuffer 移轉、改為逐列複製後通過 INVALID_ROW 位置並出現成功狀態。這項實測不等於今日新版／所有照片的原生流程全部驗收。
- 今日 npm run test:workflow 仍在 Electron 啟動階段失敗（Process failed to launch），沒有執行到桌面測試內容；已補上 3／32 層 PNG／JPEG 契約案例供可啟動的環境重測。不能把此項列為通過。

最終結果：型別檢查、ESLint、24 檔／107 項單元與協定測試通過。真實瀏覽器 GPU／codec harness（Alt 啟用大圖）72 項全部通過，整組約 22,432.4 ms；其中 PNG／JPEG 75% 皆重新解碼為 5120×7680。160 MB 為渲染工作預算，編碼器各自另計，不能視為整個程序的峰值量測。正式建置、arm64 ad-hoc app 封裝與 PACKAGE_CHECK_PASSED 通過。

## 第一階段未驗證項目盤點（2026-12-06）

本次新增 8 項對話框／預設集 handler 與真實檔案檢查，總計 24 檔／115 項通過。新增真實 GPU context lost 及新 context 重建兩項，整組含大圖共 74 項通過，約 21,208.4 ms。隔離目錄離線 npm ci（含生命週期腳本）重建 726 個套件成功。封裝檢查改為直接讀取 app.asar 的 CSP／shader 與開發 harness 排除狀態，不再以工作目錄中的 index.html 代表封裝入口。

桌面 smoke、workflow、打包版 workflow 重試仍在啟動階段失敗；DMG 重試仍為 Device not configured，沒有任何流程斷言通過。已按驗證層級更新 ROADMAP；完整結果與未完成項目見 [本次驗證矩陣](phase-1-status-2026-12-06.md)。第一階段沒有宣告完成。
