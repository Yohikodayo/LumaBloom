# MVP 色彩與效果參數政策

狀態：已實作於預覽與分塊匯出引擎；瀏覽器中的真實 GPU、JPEG／PNG 與 EXIF 方向測試已通過。完整 Electron 匯出及打包版流程尚未驗收，詳見 [最新紀錄](validation/phase-1-acceptance.md)。

## 來源與方向

- JPEG 支援 8-bit、1／3 通道、baseline／extended sequential／progressive 的中繼資料檢查；實際解碼仍由 `createImageBitmap` 確認。
- PNG 檢查簽章、IHDR、chunk 邊界、CRC、必要順序與 IEND；接受可正規化至 8-bit 的灰階、調色盤與 RGB／RGBA，不接受 16-bit。
- EXIF 方向 1–8 明確使用 `imageOrientation: 'from-image'`，方向 5–8 的解碼尺寸須互換，否則拒絕。EXIF 方向 1–8 的實際瀏覽器像素測試已通過。
- `sRGB` 或 EXIF ColorSpace=1 可標記來源為 sRGB；未標記來源明確按 sRGB 解讀，不宣稱可推定其原本色域。
- 接受 RGB matrix/TRC ICC v2／v4，包含常見 sRGB、Adobe RGB、Display P3；驗證 header、PCS、標籤範圍、矩陣與曲線後保留原始影像交由 Chromium 的色彩管理解碼，最後以 sRGB Canvas 讀回。JPEG APP2 按段號重組，拒絕重複、缺段與不一致段數；PNG iCCP 依可用工作預算解壓並驗證。
- 有效 ICC 優先於 EXIF 未校準或 PNG gAMA／cHRM 等輔助標記；沒有 ICC 時維持原本的 sRGB 檢查。CMYK／YCCK、GRAY ICC、LUT-only profile、cICP、16-bit 及損壞描述檔仍拒絕。不宣稱完整 ICC 工作流程、軟打樣、rendering intent 選擇或描述檔往返保留。
- Canvas 2D 明確指定 `colorSpace: 'srgb'`；不保留 ICC、EXIF 或來源中繼資料。來源 bitmap 可按原圖座標分塊讀取，使用完畢須關閉。

## 參數版本 1

數值定義來自 `shared/defaults/effects.ts`；所有工作以 `snapshotEffects()` 取得不可變快照。步進供控制項使用，執行期驗證接受範圍內有限數值，不強制量化至控制項步進。

| 參數 | 範圍 | 步進 | 預設 | 單位／語意 |
|---|---|---|---|---|
| threshold | 0–1 | 0.01 | 0.6 | 線性 RGB 亮度 |
| softKnee | 0–1 | 0.01 | 0.5 | 相對門檻的柔和寬度比例 |
| radiusPx | 0–8192 | 1 | 24 | 原圖像素尺度 |
| intensity | 0–8 | 0.01 | 1 | 光效倍率；1 對應 100% |
| exposureEv | −8–8 | 0.1 | 0 | 僅乘光效的 `2^EV` |
| colorize.rgb | 各通道 0–1 | — | 白色 | 非預乘 sRGB 目標色 |
| colorize.amount | 0–1 | 0.01 | 0 | 線性空間染色混合比例 |

## 亮部擷取與三尺度光暈

來源 RGB 依 sRGB 標準分段轉換為線性 RGB，乘來源 alpha 後儲存於 RGBA16F。亮度使用非預乘線性 RGB 的 `0.2126R + 0.7152G + 0.0722B`，全透明像素的光源為零。

設亮度 `L`、門檻 `T`、相對柔和比例 `K`：

```text
k = T × K
s = clamp(L − T + k, 0, 2k)
w = max(L − T, k > 0 ? s² / (4k) : 0) / L
```

`L=0` 時 `w=0`；擷取的預乘光源為 `sourceLinearPremultiplied × w × mask`。遮色片只限制光源擷取，不裁切其向周圍擴散的光暈。

設工作半徑 `R=radiusPx×pixelScale`，色散 `d=advanced.dispersionAmount`。選擇最小二次方 `a`，使 `ceil(ceil(R/(4a))×(1+0.35d))≤32`，工作半核 `n=ceil(R/(4a))`。先以 2×2 平均降採樣至 a 倍，再建立 a／2a／4a 三尺度；霧化大於 0 時另建 8a 尺度。因此原圖半徑 690 px 不會被原先 ±32 的 shader 迴圈截斷。

每通道有限核半徑為 `ceil(n×f)`，sigma 為 `max(n×f/3,0.5)`，RGB 的 f 分別為 `1+0.35d`、1、`1−0.35d`。d=0 時各通道使用相同核，來源顏色不平移；這是光效擴散尺度差異，不是對原圖作色差濾鏡。

漫射模式先水平、後垂直 Gaussian。條紋模式先沿 `(cosθ,sinθ)` 作主模糊，再沿垂直方向以 `ceil(n×(1−streakDetail)×0.2)` 作細核模糊；細節越高，條紋核心越細。角度向右為 0°、順時針為正，非整數座標明確雙線性取樣。切換模式保留旋轉與細節，漫射模式不使用這兩個值。

三尺度以 0.5／0.3／0.2 線性相加；霧化另加 `0.8×hazeAmount×8a尺度光效`，不修改來源細節或當成門檻柔和度。半徑 0 仍只取原位置光源，不產生霧化擴散。完整亮部流程、色散、霧化及合成都在線性 RGB 中進行。

雙線性上採樣以全圖像素中心為準，pixelScale 是工作像素／原圖像素。核與金字塔有量化，相鄰設定可能相同；工作尺度會隨半徑、預覽及色散切換。

染色以光效的線性亮度乘目標色的線性 RGB，與原光效混合後乘強度及 EV，不調整原圖曝光。最終輸出明確裁切至 0–1，不使用 tone mapping，也不宣稱 HDR。

## alpha 與背景

- 保留來源 alpha：`combinedPremultiplied = sourcePremultiplied + glow × sourceAlpha`，再反預乘、轉回 sRGB，輸出 alpha 使用原始 8-bit alpha；透明像素 RGBA 歸零。
- 合成背景：`combinedLinear = sourcePremultiplied + glow + backgroundLinear × (1 − sourceAlpha)`，轉回 sRGB，輸出 alpha=1。光暈可擴散到已合成的背景，不產生獨立透明光效圖層。
- 強度 0 不增加光效；保留 alpha 時可見像素直接使用原始 sRGB 位元組，避免半精度往返誤差。
- PNG 輸出 8-bit RGBA、sRGB chunk、無損 DEFLATE，不攜帶品質百分比或來源中繼資料。JPEG 使用第一方 TypeScript baseline JFIF 4:4:4、8×8 分離 DCT、標準量化表及固定有效 Huffman 表；100% 使用量化步階 1，75% 使用量化尺度 50，50% 使用尺度 100。100% 仍有 DCT／量化誤差，不能稱為無損。JPEG 格式限制寬高各 ≤65,535；這是輸出格式限制，不是匯入配額。

## 分塊與資源

以 `S=(hazeAmount>0?8:4)×a` 為最粗層全圖格線。漫射 K 為最大通道半核；條紋 K 為兩次方向模糊在 x／y 方向的最大支援和，各方向投影向上取整以涵蓋雙線性取樣。非零半徑 overlap 為 `ceil(K×S+2S−1)`，零半徑為 0。輸入起迄向外對齊 S，僅於真實原圖邊界截斷，僅輸出中央有效區。零進階設定且半徑≤128 時退化為既有 4 px 格線及 `4n+7` 支援。

舊單層請求的暫時 CPU／GPU 資源估算為輸入區域每像素 80 bytes；圖層請求按重疊輸入及有效中心分離估算：輸入每像素 32 bytes（各層均前置降採樣）或 72 bytes（含全尺寸模糊），另加 4 × 啟用層數 bytes 的遮罩；有效中心每像素 96 bytes，涵蓋讀回、累加、裁切原圖及最後合成。舊單層輸入係數為 48 或 72；具體見 estimateRenderTileBytes，這是保守估算，並非實機峰值量測。預算由工作協調器提供，貼圖與 viewport 能力只限制區塊，不作原圖解析度配額。來源解碼另計 `3 × encodedBytes + 8 × sourcePixels`，讀取區塊再計 8 bytes／pixel；這是保守估算，尚未取得桌面整體實機峰值。

PNG 編碼逐列進行，暫時預算為 `2 MiB + width × 12 bytes`，不持有完整輸出；消費者 await 寫入作為背壓。JPEG 以 8 列頻帶及 64 KiB 輸出緩衝串流編碼，預算為 `2 MiB + width × 64 bytes`。兩種編碼器已接上 export renderer／utility／main，逐筆等待確認；main 以同目錄排他暫存檔、fsync 與 rename 完成成品。取消需停止 renderer／utility 並清除暫存後才回報，完整桌面流程仍待驗收。

ICC 轉換實作依據：[Chromium ImageDecoder 色彩管理](https://chromium.googlesource.com/chromium/src.git/+/0857194e948c34d604be5362154280e76d339fc4/third_party/blink/renderer/platform/image-decoders/image_decoder.cc)。此能力不代表完整 ICC 編輯流程；實際像素證據見整合驗收中的 RGB ICC 修正。

## 進階參數與取色

EffectParameters v1 新增可選 `advanced` 精確區塊；舊七欄預設維持可讀，新區塊不可有未知欄位，不接受舊程式默默忽略新效果。

| 欄位 | 範圍／預設 | 語意 |
|---|---|---|
| mode | diffuse／streak；diffuse | 漫射或方向性條紋 |
| hazeAmount | 0–1；0 | 大尺度低頻光效增量 |
| dispersionAmount | 0–1；0 | RGB 工作核尺度差異 |
| rotationDeg | −180–180；0 | 條紋方向，順時針為正 |
| streakDetail | 0–1；0.5 | 控制垂直細核寬度，1 最細 |

預設集同時保存進階參數及目標色。取色由畫布將指標轉成原圖座標，文件來源讀取 1×1 sRGB 像素；不讀取效果、縮圖或遮罩，完全透明像素不提供目標色。取色更新既有 RGB／HSV 及開啟著色，記為一次可復原操作。

匯出中央頻帶調整為至多 1024×128，避免大半徑時每八列重算巨大的 overlap；全寬頻帶與在途列副本納入 `exportBudgets`。utility 的 JPEG 編碼仍維持八列內部頻帶，兩者不混淆。

多層合成先對各層獨立套用曝光、強度與染色，在線性 Float32 累加後，依上述 alpha／背景政策合成一次原圖。全部停用時光效總和為零；透明 alpha=0 的隱藏 RGB 依既有政策歸零。

分塊按實際矩形面積及貼圖邊長縮小中央區域，不降低光效半徑、霧化或輸出解析度。只讀回有效中心；重疊區不再配置完整浮點成品與累加。擷取後釋放不再使用的貼圖及其 framebuffer；強度為零的圖層不擴張 overlap。

## 多層串流策略

一般分塊採最大 overlap 聯集；若其最小工作集不符合預算，改採 streamed-renderer。每個局部層只讀自己的遮罩及 overlap；寬光暈以原圖座標對齊降採樣，逐級保留與原演算法相同的 RGBA16F 中間結果。各層仍從同一原圖擷取，再以 Float32 對頻帶累加並統一合成，避免圖層間飽和裁切或光源回授。

全寬累加頻帶為 16 bytes／pixel，先限制於工作預算的八分之一；有效 tile 與貼圖上限再單獨檢查。各低解析度場依真實 typed-array byteLength 計費，快取會逐出舊層，準備峰值以基底每像素 80 bytes 保守預留；讀回／合成每個有效像素預留 96 bytes。預算不再是所有層場大小乘三的總和。無法容納單層最小峰值時仍拒絕，不移除效果或降低尺寸。
