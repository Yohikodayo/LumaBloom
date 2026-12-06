import { EngineError } from "../errors";
import { jpegWorkingBytes } from "../encoding/jpeg-encoder";
import { pngWorkingBytes } from "../encoding/png-encoder";
import { checkedPixelCount } from "../tiles/tile-planner";
/** 寬光暈使用較高頻帶避免反覆計算相同重疊區，仍不配置全圖成品。 */
export const EXPORT_BAND_HEIGHT = 128;

/** 扣除來源、完整寬度頻帶與編碼器後，才配置渲染預算，避免固定比例誤拒絕大圖。 */
export function exportBudgets(
  width: number,
  height: number,
  encodedBytes: number,
  availableBytes: number,
  format: "png" | "jpeg",
): { sourceBytes: number; bandBytes: number; encoderBytes: number; renderBytes: number } {
  const pixels = checkedPixelCount(width, height);
  if (!Number.isSafeInteger(encodedBytes) || encodedBytes < 1 ||
      !Number.isSafeInteger(availableBytes) || availableBytes < 1)
    throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
  const sourceBytes = encodedBytes * 3 + pixels * 8;
  // 除頻帶本身，納入送出列與結構化複製在途副本。
  const bandBytes = width * (Math.min(EXPORT_BAND_HEIGHT, height) + 3) * 4;
  const encoderBytes = format === "png" ? pngWorkingBytes(width) : jpegWorkingBytes(width);
  const remaining = availableBytes - sourceBytes - bandBytes - encoderBytes;
  if (!Number.isSafeInteger(sourceBytes) || remaining < 2)
    throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
  return { sourceBytes, bandBytes, encoderBytes, renderBytes: Math.floor(remaining / 2) };
}
