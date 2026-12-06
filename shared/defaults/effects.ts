import type { EffectParameters, AdvancedEffects } from "../contracts/effects";

/** 介面與引擎共用的原圖參數範圍；大半徑另由自適應金字塔限制工作核大小。 */
export const EFFECT_LIMITS = Object.freeze({
  threshold: { min: 0, max: 1, step: 0.01 },
  softKnee: { min: 0, max: 1, step: 0.01 },
  radiusPx: { min: 0, max: 8192, step: 1 },
  intensity: { min: 0, max: 8, step: 0.01 },
  exposureEv: { min: -8, max: 8, step: 0.1 },
  amount: { min: 0, max: 1, step: 0.01 },
});

/** 舊參數缺少擴充區塊時維持原本漫射外觀。 */
export function defaultAdvanced(): AdvancedEffects {
  return { mode: "diffuse", hazeAmount: 0, dispersionAmount: 0, rotationDeg: 0, streakDetail: 0.5 };
}

/** 每次回傳獨立快照，避免預設或歷史紀錄被外部修改。 */
export function defaultEffects(): EffectParameters {
  return {
    schemaVersion: 1,
    threshold: 0.6,
    softKnee: 0.5,
    radiusPx: 24,
    intensity: 1,
    exposureEv: 0,
    colorize: { rgb: [1, 1, 1], amount: 0 },
  };
}
