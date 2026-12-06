# 第一階段桌面基礎驗證

> 歷史紀錄：以下保留較早階段的結果；最新實作、GPU 驗證、封裝及尚存阻礙見 [整合驗收](phase-1-acceptance.md)。

日期：2026-12-05（Asia/Taipei）。對應 ROADMAP 1.1 及 1.2 起始診斷，第一階段未完成。

後續已加入影像引擎、分塊與 PNG 原型，最新證據見 [影像原型驗證](./phase-1-engine-prototype.md)；此處保留桌面基礎的實機限制。

## 已實作

- Angular 21 Standalone、Signals、TypeScript strict、嚴格模板、SCSS、固定產物路徑。
- Node.js 24.16.0、npm 11.13.0、精確直接依賴與 npm 鎖定檔。
- Electron 主視窗生命週期、單實例、最小視窗尺寸與 macOS 選單。
- 單檔 sandbox preload；`getAppInfo()` 不接受參數，不回傳任意路徑或 IPC 物件。
- IPC 驗證主視窗、主 frame、精確 URL 及 `unknown` 請求；回應經 preload 及 UI 再驗證。
- `contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`；禁止導覽、新視窗、WebView、下載及權限。
- 正式 `app://` 資源協定、路徑與副檔名限制、CSP 與每次回應的 Angular 樣式 nonce。
- 開發程序就緒等待、埠衝突拒絕、退出清理腳本；執行期尚未驗收。
- 真實 GPU 診斷程式：WebGL 2、浮點擴充、RGBA16F framebuffer、已知值浮點讀回與清理。
- sRGB／線性 RGB 轉換函式；不等同已建立完整色彩管線。

## 驗證結果

| 檢查 | 結果與限制 |
|---|---|
| `npm ci --offline --ignore-scripts --cache .npm --no-audit --no-fund` | 通過；588 個套件，由本機快取重建鎖定依賴；刻意不包含二進位安裝腳本 |
| `npm run typecheck` | 通過：Angular、Electron、shared、engine 及測試 |
| `npm run lint` | 通過：含 engine／shared 平台依賴限制 |
| `npm test` | 通過：目前共 38 項，包含原有 14 項桌面基礎測試與新增影像／排程／PNG 測試 |
| `npm run build` | 通過：Angular 與 main／preload 產物；不是完整編輯器建置 |
| `npm run dev` | 開發程序未能啟動；目前受限執行環境無法完成本機埠監聽，腳本回報失敗並結束，未取得互動開發驗收 |
| 桌面啟動煙霧測試 | 失敗：Electron 以 SIGABRT 結束；macOS crash report 位於 `_RegisterApplication`／NSMenu 初始化，未進入專案入口 |
| 真實 GPU 與打包後離線流程 | 未執行成功：桌面啟動阻礙；無 `.app`／`.dmg` 發行產物 |

單元測試不取代桌面啟動、真實 GPU、分塊數值比較或封裝驗收。煙霧測試使用正式本機協定，不使用開發伺服器；測試有逾時並終止其子程序。

## 尚未解除的阻礙

1. npm registry 解析失敗（`ENOTFOUND registry.npmjs.org`），無法取得本機快取以外的依賴與驗證版本。Electron 暫以快取內 39.8.10 作開發用途，尚未符合受支援發布版本的驗收；electron-builder 未取得，不建立虛假的打包指令。
2. Electron 在目前執行環境的 macOS UI 註冊階段崩潰。未降低 sandbox、contextIsolation 或 webSecurity；目前不能宣告 renderer 隔離、GPU 能力與桌面流程已實機驗收。
3. Angular 開啟磁碟快取時出現原生記憶體釋放 SIGABRT；關閉 `cli.cache.enabled` 後正式建置通過。未修改 node_modules 的程式碼。

`lru-cache` 11.x 與 `tar` 7.x 暫時固定至本機可取得的 11.5.3／7.5.23，以避免離線解析選到缺少封存檔的版本。恢復 registry 連線後需重新驗證依賴與安全性，再決定是否移除 overrides；目前不宣告已通過套件安全稽核。

## 接續順序

先完成受支援 Electron／electron-builder 版本選擇、正常 `npm ci`、桌面啟動與隔離驗收，再完成 1.2 解碼、色彩、多尺度 Bloom、分塊與編碼原型。原型通過後才進入 1.3–1.7 的完整編輯、遮色片、預設集、輸出與 macOS 交付。未完成的控制項不顯示為可用。

## 參考

- [Angular 版本相容性](https://angular.dev/reference/versions)：Angular 21 與 Node.js／TypeScript 的相容範圍。
- [Electron 安全要求](https://www.electronjs.org/docs/latest/tutorial/security)：隔離、sandbox、導覽限制與 CSP。
- [Electron sandbox preload](https://www.electronjs.org/docs/latest/tutorial/sandbox)：sandbox preload 的模組載入限制。
