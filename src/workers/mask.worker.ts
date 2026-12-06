import { isMask, record } from "../../shared/validation/editor";
import { rasterizeMask } from "../engine/mask/mask-rasterizer";

/** 遮色片 CPU 工作在獨立 Worker 執行，只回傳可轉移結果，不操作 UI 或檔案。 */
self.onmessage = (event: MessageEvent<unknown>): void => {
  const data = event.data;
  if (
    !record(data) ||
    typeof data["id"] !== "number" ||
    !isMask(data["mask"]) ||
    typeof data["scale"] !== "number"
  )
    return;
  try {
    const mask = data["mask"];
    const weights = rasterizeMask(
      mask,
      { x: 0, y: 0, width: mask.width, height: mask.height },
      data["scale"],
    );
    self.postMessage({ id: data["id"], buffer: weights.buffer }, [
      weights.buffer,
    ]);
  } catch {
    self.postMessage({ id: data["id"], error: true });
  }
};
