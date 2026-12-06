# 打包與發布紀錄

日期：2026-12-05，Asia/Taipei。開發版本 0.0.0、arm64、app ID `local.lumabloom.development`。尚未公開發布。

## 已產生

- `release/mac-arm64/LumaBloom.app`：Electron 45.6.1、約 268 MiB、第一階段功能建置。
- `release/LumaBloom-0.0.0-arm64.zip`：上述 `.app` 的備份封裝，約 114 MiB；ZIP 完整性檢查通過，非 DMG 安裝驗收替代品。
- ad-hoc 簽章；`codesign --verify --deep --strict` 通過。沒有 TeamIdentifier／Developer ID／Apple 公證。
- 封裝資源檢查通過：UI、遮罩 Worker、匯出 renderer、main、兩份 preload、utility 均存在，未混入 tests、node_modules 或機密資料。

## 可重現指令

```sh
npm ci
electron_config_cache="$PWD/.cache/electron" node node_modules/electron/install.js
npm run typecheck
npm run lint
npm test
npm run test:e2e
npm run test:workflow
ELECTRON_BUILDER_CACHE="$PWD/.cache/electron-builder" npm run pack:mac
npm run test:packaged
ELECTRON_BUILDER_CACHE="$PWD/.cache/electron-builder" npm run dist:mac
```

electron-builder 使用本機已安裝的 Electron distribution，無須另寫全域 Electron 快取。`ELECTRON_BUILDER_CACHE` 僅變更建置工具快取；不變更作業系統權限或安全政策。

ZIP 備份指令：

```sh
/usr/bin/ditto -c -k --sequesterRsrc --keepParent release/mac-arm64/LumaBloom.app release/LumaBloom-0.0.0-arm64.zip
```

## 目前阻礙

使用者已確認開發版可手動匯入照片；代理環境中的桌面煙霧測試仍在 macOS 應用初始化 SIGABRT；打包版 Playwright 測試回報 `Process failed to launch!`，尚未通過原生工作流程及離線匯出。DMG 建立在 `hdiutil create` 階段回報 `Device not configured`，沒有成功 DMG。執行環境不允許提升權限，不能在本次工作內繞過。

最低系統設定 macOS 13，尚未於該版本實機驗證。預設 Electron 圖示尚未替換。ZIP／app 可供後續測試，不能標示為已驗收安裝版。

## 公開發布前

採直接散布，由使用者下載 DMG 後自行安裝；不上架 Mac App Store，不要求 Developer ID、Apple 公證或 stapling。保留 ad-hoc 簽章與封裝完整性檢查；這些本機檢查不代表 Apple 核可。

完成 [驗收待辦](validation/phase-1-acceptance.md)、實測效能與最終 DMG 安裝；改用正式 app ID／圖示。在透過實際下載管道取得的最終產物上，確認首次手動允許、啟動、離線 GPU 編輯及成品輸出，不能僅以建置目錄內的 app 測試取代。安裝指引見 [README](../README.md#使用者自行安裝)與 [Apple 說明](https://support.apple.com/zh-tw/102445)。不要求停用全系統 Gatekeeper。

取消 Apple 公證需求不解除目前的 SIGABRT、打包版啟動失敗或 DMG 建立失敗；仍須修復並重新驗收。未配置自動更新、Intel 產物或正式 release tag。

## 最新功能產物

2026-12-05：重新建置 `release/mac-arm64/LumaBloom.app`，包含 RGB ICC、編碼跨 V8 context 修正，以及大範圍漫射、條紋、霧化、色散與取色。`npm run pack:mac` 及封裝／深層 ad-hoc 簽章檢查通過，ZIP 備份亦已更新並通過壓縮資料完整性檢查。

這是可供測試的本機產物，未通過完整桌面／最終安裝版驗收；DMG 仍未成功產生。使用開發版需停止後重新執行 `npm run dev`，更新 main、preload、獨立匯出 renderer 及 utility。

## 第一階段驗證複核（2026-12-06）

現有 app 的深層 ad-hoc 簽章與直接 app.asar 資源檢查通過；今日重新執行打包版流程測試仍在啟動階段失敗。使用既有 app 的 DMG 重建仍回報 hdiutil create failed - Device not configured，沒有可進入掛載安裝驗收的成功 DMG。115 項單元／協定及 74 項瀏覽器 GPU／codec 通過，不代表上述原生交付流程通過。詳見 [本次驗證矩陣](validation/phase-1-status-2026-12-06.md)。
