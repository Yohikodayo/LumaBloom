import { EngineError } from "../errors";
import type { PixelRect } from "../tiles/tile-planner";
import type { TileSource } from "../tiles/tile-renderer";
import { inspectImage, type ImageMetadata } from "./inspect-image";
import { inflateProfile, validateRgbProfile } from "./icc-profile";

/** 正規化解碼來源，保留 ImageBitmap 供分塊讀取，使用完畢必須 dispose。 */
export interface DecodedImage extends TileSource {
  readonly metadata: ImageMetadata;
  readonly residentEstimateBytes: number;
  preview(maxEdge: number): Promise<import("../render-engine").PixelImage>;
  dispose(): void;
}

/**
 * 保留 RGB ICC 交由瀏覽器色彩管理，採用 EXIF 方向，再以 sRGB Canvas 正規化。
 * availableBytes 由工作協調器按實際可用資源提供，不是固定匯入大小配額。
 */
export async function decodeImage(
  bytes: Uint8Array<ArrayBuffer>,
  availableBytes: number,
  signal?: AbortSignal,
): Promise<DecodedImage> {
  if (signal?.aborted) throw new EngineError("CANCELLED");
  const metadata = inspectImage(bytes);
  // 納入輸入、Blob／解碼暫時副本與來源 bitmap，不僅計算最後一份 RGBA。
  const estimate = bytes.byteLength * 3 + metadata.width * metadata.height * 8;
  if (!Number.isSafeInteger(availableBytes) || availableBytes < estimate)
    throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
  if (metadata.compressedProfile) {
    const profile = await inflateProfile(metadata.compressedProfile.slice(), availableBytes - estimate, signal);
    validateRgbProfile(profile);
  }
  if (signal?.aborted) throw new EngineError("CANCELLED");
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(
      new Blob([bytes], {
        type: metadata.format === "png" ? "image/png" : "image/jpeg",
      }),
      {
        imageOrientation: "from-image",
        colorSpaceConversion: "default",
        premultiplyAlpha: "none",
      },
    );
  } catch {
    throw new EngineError("INVALID_IMAGE");
  }
  const swapped = metadata.orientation >= 5;
  const width = swapped ? metadata.height : metadata.width;
  const height = swapped ? metadata.width : metadata.height;
  if (signal?.aborted || bitmap.width !== width || bitmap.height !== height) {
    bitmap.close();
    throw new EngineError(signal?.aborted ? "CANCELLED" : "INVALID_IMAGE");
  }
  let closed = false;
  return {
    width,
    height,
    metadata,
    residentEstimateBytes: estimate,
    async preview(maxEdge: number) {
      if (closed) throw new EngineError("ENGINE_DISPOSED");
      if (!Number.isSafeInteger(maxEdge) || maxEdge < 1)
        throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
      const scale = Math.min(1, maxEdge / Math.max(width, height));
      const w = Math.ceil(width * scale),
        h = Math.ceil(height * scale);
      if (estimate + w * h * 8 > availableBytes)
        throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
      const canvas = new OffscreenCanvas(w, h);
      try {
        const context = canvas.getContext("2d", {
          colorSpace: "srgb",
          willReadFrequently: true,
        });
        if (!context) throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
        context.drawImage(bitmap, 0, 0, w, h);
        return {
          width: w,
          height: h,
          rgba: context.getImageData(0, 0, w, h, { colorSpace: "srgb" }).data,
        };
      } finally {
        canvas.width = 1;
        canvas.height = 1;
      }
    },
    async read(rect: PixelRect) {
      if (closed) throw new EngineError("ENGINE_DISPOSED");
      if (signal?.aborted) throw new EngineError("CANCELLED");
      if (
        ![rect.x, rect.y, rect.width, rect.height].every(
          Number.isSafeInteger,
        ) ||
        rect.x < 0 ||
        rect.y < 0 ||
        rect.width < 1 ||
        rect.height < 1 ||
        rect.x + rect.width > width ||
        rect.y + rect.height > height
      )
        throw new EngineError("INVALID_IMAGE");
      if (estimate + rect.width * rect.height * 8 > availableBytes)
        throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
      const canvas = new OffscreenCanvas(rect.width, rect.height);
      try {
        const context = canvas.getContext("2d", {
          colorSpace: "srgb",
          willReadFrequently: true,
        });
        if (!context) throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
        context.drawImage(
          bitmap,
          rect.x,
          rect.y,
          rect.width,
          rect.height,
          0,
          0,
          rect.width,
          rect.height,
        );
        const pixels = context.getImageData(0, 0, rect.width, rect.height, {
          colorSpace: "srgb",
        });
        return {
          image: { width: rect.width, height: rect.height, rgba: pixels.data },
        };
      } catch (error) {
        if (error instanceof EngineError) throw error;
        throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
      } finally {
        canvas.width = 1;
        canvas.height = 1;
      }
    },
    dispose() {
      if (!closed) {
        closed = true;
        bitmap.close();
      }
    },
  };
}
