import type { AdvancedEffects } from "../../../shared/contracts/effects";
import { defaultAdvanced } from "../../../shared/defaults/effects";
import { EngineError } from "../errors";
import { isAdvancedEffects } from "../../../shared/validation/effects";

/** 大半徑以額外二倍降採樣層處理，保持每次 Gaussian 半核最多 32 個工作像素。 */
export function bloomGeometry(radiusPx: number, pixelScale = 1, advanced: AdvancedEffects = defaultAdvanced()) {
  if (!Number.isFinite(radiusPx) || radiusPx < 0 || radiusPx > 8192 ||
      !Number.isFinite(pixelScale) || pixelScale <= 0 || pixelScale > 1 || !isAdvancedEffects(advanced))
    throw new EngineError("INVALID_EFFECT_PARAMETERS");
  let scale = 1;
  while (Math.ceil(Math.ceil(radiusPx * pixelScale / (4 * scale)) * (1 + 0.35 * advanced.dispersionAmount)) > 32) scale *= 2;
  const radius = Math.ceil(radiusPx * pixelScale / (4 * scale));
  const maxRadius = Math.ceil(radius * (1 + 0.35 * advanced.dispersionAmount));
  const grid = scale * (advanced.hazeAmount > 0 ? 8 : 4);
  const angle = advanced.rotationDeg * Math.PI / 180;
  const narrow = Math.ceil(radius * (1 - advanced.streakDetail) * 0.2);
  const sideRadius = Math.ceil(narrow * (1 + 0.35 * advanced.dispersionAmount));
  const axisSupport = advanced.mode === "streak"
    ? Math.max(Math.ceil(maxRadius * Math.abs(Math.cos(angle))) + Math.ceil(sideRadius * Math.abs(Math.sin(angle))), Math.ceil(maxRadius * Math.abs(Math.sin(angle))) + Math.ceil(sideRadius * Math.abs(Math.cos(angle))))
    : maxRadius;
  return { scale, radius, narrow, grid, support: radius === 0 ? 0 : Math.ceil(axisSupport * grid + 2 * grid - 1) };
}
