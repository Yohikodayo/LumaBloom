import type { EffectParameters, AdvancedEffects } from "../contracts/effects";
import { EFFECT_LIMITS } from "../defaults/effects";

/** 驗證外部 JSON／IPC 參數，不接受未知欄位、NaN、Infinity 或非版本 1 的資料。 */
export function isEffectParameters(value: unknown): value is EffectParameters {
  if (
    !record(value) ||
    Object.keys(value).length !== (value["advanced"] === undefined ? 7 : 8) ||
    value["schemaVersion"] !== 1
  )
    return false;
  if (
    !Object.keys(value).every((key) =>
      [
        "schemaVersion",
        "threshold",
        "softKnee",
        "radiusPx",
        "intensity",
        "exposureEv",
        "colorize",
        "advanced",
      ].includes(key),
    )
  )
    return false;
  if (value["advanced"] !== undefined) {
    if (!isAdvancedEffects(value["advanced"])) return false;
  }
  for (const key of [
    "threshold",
    "softKnee",
    "radiusPx",
    "intensity",
    "exposureEv",
  ] as const) {
    const number = value[key];
    const limit = EFFECT_LIMITS[key];
    if (
      typeof number !== "number" ||
      !Number.isFinite(number) ||
      number < limit.min ||
      number > limit.max
    )
      return false;
  }
  const color = value["colorize"];
  return (
    record(color) &&
    Object.keys(color).length === 2 &&
    Object.keys(color).every((key) => key === "amount" || key === "rgb") &&
    unit(color["amount"]) &&
    Array.isArray(color["rgb"]) &&
    color["rgb"].length === 3 &&
    color["rgb"].every(unit)
  );
}

/** 驗證進階效果精確欄位，亦供公開分塊規劃器檢查呼叫者輸入。 */
export function isAdvancedEffects(a: unknown): a is AdvancedEffects {
  return record(a) && Object.keys(a).length === 5 &&
    Object.keys(a).every(k => ["mode", "hazeAmount", "dispersionAmount", "rotationDeg", "streakDetail"].includes(k)) &&
    (a["mode"] === "diffuse" || a["mode"] === "streak") &&
    unit(a["hazeAmount"]) && unit(a["dispersionAmount"]) && unit(a["streakDetail"]) &&
    typeof a["rotationDeg"] === "number" && Number.isFinite(a["rotationDeg"]) && Math.abs(a["rotationDeg"]) <= 180;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function unit(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 1
  );
}

/** 驗證後複製成不可變快照，適用預覽、匯出與歷史紀錄。 */
export function snapshotEffects(value: unknown): EffectParameters {
  if (!isEffectParameters(value)) throw new Error("INVALID_EFFECT_PARAMETERS");
  return Object.freeze({
    schemaVersion: 1,
    threshold: value.threshold,
    softKnee: value.softKnee,
    radiusPx: value.radiusPx,
    intensity: value.intensity,
    exposureEv: value.exposureEv,
    ...(value.advanced ? { advanced: Object.freeze({
      mode: value.advanced.mode,
      hazeAmount: value.advanced.hazeAmount,
      dispersionAmount: value.advanced.dispersionAmount,
      rotationDeg: value.advanced.rotationDeg,
      streakDetail: value.advanced.streakDetail,
    }) } : {}),
    colorize: Object.freeze({
      rgb: Object.freeze([...value.colorize.rgb]) as readonly [
        number,
        number,
        number,
      ],
      amount: value.colorize.amount,
    }),
  });
}
