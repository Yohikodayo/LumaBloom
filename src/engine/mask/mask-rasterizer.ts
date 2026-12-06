import type { MaskDocument } from "../../../shared/contracts/editor";
import { isMask } from "../../../shared/validation/editor";
import { EngineError } from "../errors";
import type { PixelRect } from "../tiles/tile-planner";

/**
 * 原圖座標筆刷像素化；初始全 1，erase 抑制光源、paint 恢復光源。
 * 每筆採最大覆蓋，避免筆畫取樣密度改變透明度；不同筆畫依序合成。
 * rect 與 pixelScale 共用原圖座標，預覽／分塊都呼叫本函式。
 */
export function rasterizeMask(
  mask: MaskDocument,
  rect: PixelRect,
  pixelScale = 1,
): Float32Array<ArrayBuffer> {
  if (
    !isMask(mask) ||
    !Number.isFinite(pixelScale) ||
    pixelScale <= 0 ||
    pixelScale > 1
  )
    throw new EngineError("INVALID_MASK");
  const width = Math.ceil(rect.width * pixelScale),
    height = Math.ceil(rect.height * pixelScale);
  const scaleX = width / rect.width,
    scaleY = height / rect.height;
  const output = new Float32Array(width * height).fill(1);
  for (const stroke of mask.strokes) {
    const coverage = new Float32Array(output.length);
    const stamp = (x: number, y: number): void => {
      const r = stroke.radiusPx;
      const left = Math.max(0, Math.floor((x - r - rect.x) * scaleX));
      const right = Math.min(width - 1, Math.ceil((x + r - rect.x) * scaleX));
      const top = Math.max(0, Math.floor((y - r - rect.y) * scaleY));
      const bottom = Math.min(height - 1, Math.ceil((y + r - rect.y) * scaleY));
      for (let yy = top; yy <= bottom; yy++)
        for (let xx = left; xx <= right; xx++) {
          const distance =
            Math.hypot(
              rect.x + (xx + 0.5) / scaleX - x,
              rect.y + (yy + 0.5) / scaleY - y,
            ) / r;
          const t =
            distance <= stroke.hardness
              ? 1
              : distance >= 1
                ? 0
                : (1 - distance) / (1 - stroke.hardness);
          const alpha = t * t * (3 - 2 * t);
          const i = yy * width + xx;
          coverage[i] = Math.max(coverage[i]!, alpha);
        }
    };
    stroke.points.forEach((p, index) => {
      const previous = stroke.points[index - 1] ?? p;
      const steps = Math.max(
        1,
        Math.ceil(
          Math.hypot(p.x - previous.x, p.y - previous.y) /
            (stroke.radiusPx * 0.25),
        ),
      );
      for (let i = 0; i <= steps; i++)
        stamp(
          previous.x + ((p.x - previous.x) * i) / steps,
          previous.y + ((p.y - previous.y) * i) / steps,
        );
    });
    for (let i = 0; i < output.length; i++)
      output[i] =
        stroke.tool === "erase"
          ? output[i]! * (1 - coverage[i]!)
          : output[i]! + (1 - output[i]!) * coverage[i]!;
  }
  return output;
}
