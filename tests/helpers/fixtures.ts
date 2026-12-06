import type { PixelImage } from "../../src/engine/render-engine";
import type { PixelRect } from "../../src/engine/tiles/tile-planner";

export type FixtureKind = "point" | "gradient" | "transparent" | "boundary";

/** 確定性的合成影像，不依賴原始照片、亂數或網路。 */
export function fixture(
  kind: FixtureKind,
  width = 97,
  height = 73,
): PixelImage {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      let rgb = 0;
      let alpha = 255;
      if (kind === "gradient")
        rgb = Math.round((x / Math.max(1, width - 1)) * 255);
      if (
        kind === "point" &&
        x === Math.floor(width / 2) &&
        y === Math.floor(height / 2)
      )
        rgb = 255;
      if (kind === "boundary" && x >= 30 && x <= 34 && y >= 20 && y <= 50)
        rgb = 255;
      if (kind === "transparent") {
        rgb = 255;
        alpha = x < width / 3 ? 0 : x < (width * 2) / 3 ? 128 : 255;
      }
      rgba[i] = rgb;
      rgba[i + 1] = kind === "boundary" ? Math.round(rgb * 0.6) : rgb;
      rgba[i + 2] = kind === "boundary" ? Math.round(rgb * 0.2) : rgb;
      rgba[i + 3] = alpha;
    }
  return { width, height, rgba };
}

/** 測試來源以全圖座標擷取，不重新縮放或正規化。 */
export function crop(image: PixelImage, rect: PixelRect): PixelImage {
  const rgba = new Uint8ClampedArray(rect.width * rect.height * 4);
  for (let row = 0; row < rect.height; row++) {
    const start = ((rect.y + row) * image.width + rect.x) * 4;
    rgba.set(
      image.rgba.subarray(start, start + rect.width * 4),
      row * rect.width * 4,
    );
  }
  return { width: rect.width, height: rect.height, rgba };
}

/** 固定 2×2 box 平均，僅供縮圖數值驗證。 */
export function halfImage(image: PixelImage): PixelImage {
  const width = Math.ceil(image.width / 2),
    height = Math.ceil(image.height / 2);
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let dy = 0; dy < 2; dy++)
          for (let dx = 0; dx < 2; dx++) {
            sum +=
              image.rgba[
                (Math.min(image.height - 1, y * 2 + dy) * image.width +
                  Math.min(image.width - 1, x * 2 + dx)) *
                  4 +
                  c
              ]!;
          }
        rgba[(y * width + x) * 4 + c] = Math.round(sum / 4);
      }
  return { width, height, rgba };
}
