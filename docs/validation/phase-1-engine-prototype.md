# 第一階段影像引擎原型驗證

> 歷史紀錄：以下保留較早階段的結果；最新實作、GPU 驗證、封裝及尚存阻礙見 [整合驗收](phase-1-acceptance.md)。

日期：2026-12-05（Asia/Taipei）。接續桌面基礎；ROADMAP 1.2 仍未整體驗收，不視為 MVP 完成。

## 已實作的原型

| 範圍 | 程式與證據 | 尚待驗收 |
|---|---|---|
| 效果模型 | 版本、範圍、預設、不可變快照；拒絕未知欄位、非有限值與越界 | UI 控制項與格式持久化 |
| 色彩／光源 | sRGB 轉換、預乘 alpha、門檻函式；全亮度與柔和設定的單調性測試 | shader 實際數值、來源解碼像素 |
| WebGL Bloom | 三尺度、有限 Gaussian、線性合成、染色／EV／背景、RGBA8 讀回；GLSL 隨模組打包 | 實際 shader 編譯、GPU 效能與 context lost 流程 |
| 分塊 | 全圖 4 px 對齊、累積支援範圍、惰性區塊、中央裁切、資源預算 | 真實 GPU 分塊對照 |
| 排程 | 單工作參數快照、逐塊 await 寫入背壓、取消與來源／寫入錯誤 | UI 預覽過期工作管理、跨程序清理 |
| 來源檢查 | PNG CRC／結構與 JPEG metadata、EXIF 方向、色彩拒絕政策；預算拒絕與 bitmap 清理測試 | 真正 JPEG／PNG 解碼、方向與顏色 fixture |
| PNG 編碼 | 第一方 TypeScript chunk／CRC 與平台 CompressionStream；無新增套件授權，逐列無損壓縮 | utility process 整合、實機峰值、JPEG 編碼器 |

參數與完整數學定義見 [色彩政策](../color-policy.md)。CPU 數值參考僅供測試，不是 GPU 能力不足時的替代引擎。

## 數值容差與實際結果

| 比較 | 容差（8-bit 通道單位） | 本次結果 |
|---|---|---|
| sRGB 8-bit 全範圍往返 | 浮點絕對誤差 < 1e−12 | 通過 |
| CPU 參考分塊／整張 | max=0、RMSE=0 | 黑底亮點、漸層、透明邊緣、跨區塊亮源皆通過，包含奇數尺寸 |
| GPU／Float64 CPU 參考 | max≤3、RMSE≤0.75 | 尚未執行成功 |
| GPU 分塊／整張 | max≤1、RMSE≤0.1 | 尚未執行成功 |
| 1/2 預覽／縮小完整輸出 | max≤12、RMSE≤3；限既定 192×128 平滑漸層 fixture | 尚未執行成功；不宣稱所有照片適用 |
| PNG 解壓還原 | 每列 RGBA 完全一致，含透明度 | 通過 |

CPU 測試使用 97×73 合成來源、23 px 中央區塊、不同光源與透明度；區塊覆蓋另以 501×333／128 px 貼圖上限驗證。此數字不是效能或硬體支援承諾。

## 檢查指令

```sh
npm run typecheck
npm test
npm run lint
npm run build
npm run build:gpu-tests
```

型別檢查、38 項單元測試、靜態檢查、應用建置與獨立 GPU 測試頁建置均通過。`npm run test:e2e` 本次重跑仍在 Electron 啟動階段 SIGABRT，未通過。`build:gpu-tests` 只建置，不等同執行 GPU 測試；產物為 `dist/gpu-tests/index.html` 與 `runner.js`，不包含使用者照片、Node 能力或遠端資源。

## 執行環境阻礙與後續順序

- npm registry 仍回報 DNS 解析錯誤，electron-builder／新的二進位與 JPEG 編碼依賴未取得；未變更既有開發用 Electron 版本。
- 桌面測試仍受 macOS 應用註冊階段 SIGABRT 阻擋，不能確認 renderer 隔離與真實 GPU。
- 獨立測試頁的本機 file 協定導覽遭瀏覽器安全政策拒絕，僅允許 HTTP／HTTPS；未繞過該限制，未將頁面建置成功當成 GPU 測試通過。
- 不填造峰值記憶體、預覽延遲或匯出時間；目前只有資源估算與 CPU 單元測試。

下一步必須在可正常啟動且取得必要依賴的環境完成真實解碼／GPU 數值驗證、JPEG 編碼器選擇、export renderer／utility／main 串接，再進入完整編輯介面與打包流程。未完成的控制項仍不顯示為可用。

## 規格參考

- [Khronos EXT_color_buffer_float](https://registry.khronos.org/webgl/extensions/EXT_color_buffer_float/)
- [W3C PNG 規格](https://www.w3.org/TR/png/)
- [WHATWG Compression Standard](https://compression.spec.whatwg.org/)
