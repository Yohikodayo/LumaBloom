import { EngineError } from "../errors";
import type { DecodedImage } from "./decode-image";

/** 原圖座標取樣正規化後的 sRGB 像素；不接收預覽／效果 Canvas，透明像素回傳 null。 */
export async function sampleSourceColor(source: Pick<DecodedImage, "width" | "height" | "read">, point: { x: number; y: number }): Promise<string | null> {
  if (![point.x, point.y].every(Number.isFinite) || point.x < 0 || point.y < 0 || point.x >= source.width || point.y >= source.height)
    throw new EngineError("INVALID_IMAGE");
  const { image } = await source.read({ x: Math.floor(point.x), y: Math.floor(point.y), width: 1, height: 1 });
  if (image.width !== 1 || image.height !== 1 || image.rgba.length !== 4) throw new EngineError("INVALID_IMAGE");
  if (image.rgba[3] === 0) return null;
  return "#" + Array.from(image.rgba.subarray(0, 3), v => v.toString(16).padStart(2, "0")).join("");
}
