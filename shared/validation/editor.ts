import { isEffectParameters, snapshotEffects } from "./effects";
import { MAX_GLOW_LAYERS, type ExportRequest, type MaskDocument, type Preset, type GlowLayer } from "../contracts/editor";

export function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function keys(
  value: Record<string, unknown>,
  names: readonly string[],
): boolean {
  return (
    Object.keys(value).length === names.length &&
    Object.keys(value).every((name) => names.includes(name))
  );
}
export function isId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f-]{27}$/.test(value);
}
export function isName(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= 80 &&
    [...value].every((character) => character.charCodeAt(0) >= 32)
  );
}
/** 遮色片限制的是 IPC／歷史資料預算，不限制圖片解析度。 */
export function isMask(value: unknown): value is MaskDocument {
  if (
    !record(value) ||
    !keys(value, ["schemaVersion", "width", "height", "strokes"]) ||
    value["schemaVersion"] !== 1 ||
    !Number.isSafeInteger(value["width"]) ||
    !Number.isSafeInteger(value["height"]) ||
    Number(value["width"]) < 1 ||
    Number(value["height"]) < 1 ||
    !Array.isArray(value["strokes"]) ||
    value["strokes"].length > 4096
  )
    return false;
  let count = 0;
  return value["strokes"].every((stroke: unknown) => {
    if (
      !record(stroke) ||
      !keys(stroke, ["tool", "radiusPx", "hardness", "points"]) ||
      !(stroke["tool"] === "paint" || stroke["tool"] === "erase") ||
      typeof stroke["radiusPx"] !== "number" ||
      !Number.isFinite(stroke["radiusPx"]) ||
      stroke["radiusPx"] < 0.5 ||
      stroke["radiusPx"] > 4096 ||
      typeof stroke["hardness"] !== "number" ||
      !Number.isFinite(stroke["hardness"]) ||
      stroke["hardness"] < 0 ||
      stroke["hardness"] > 1 ||
      !Array.isArray(stroke["points"]) ||
      stroke["points"].length === 0
    )
      return false;
    count += stroke["points"].length;
    if (count > 100_000) return false;
    return stroke["points"].every(
      (p: unknown) =>
        record(p) &&
        keys(p, ["x", "y"]) &&
        typeof p["x"] === "number" &&
        Number.isFinite(p["x"]) &&
        p["x"] >= 0 &&
        p["x"] <= Number(value["width"]) &&
        typeof p["y"] === "number" &&
        Number.isFinite(p["y"]) &&
        p["y"] >= 0 &&
        p["y"] <= Number(value["height"]),
    );
  });
}
export function isPreset(value: unknown): value is Preset {
  return (
    record(value) &&
    keys(value, ["id", "name", "builtin", "schemaVersion", "parameters"]) &&
    value["schemaVersion"] === 1 &&
    isName(value["name"]) &&
    (isId(value["id"]) || (value["builtin"] === true && ["builtin-soft", "builtin-portrait", "builtin-streak"].includes(String(value["id"])))) &&
    typeof value["builtin"] === "boolean" &&
    isEffectParameters(value["parameters"])
  );
}
/** 驗證匯出快照，拒絕任意路徑與未支援的格式／品質／額外欄位。 */
export function isExportRequest(value: unknown): value is ExportRequest {
  return (
    record(value) &&
    keys(value, [
      "documentId",
      "parameters",
      "mask",
      "format",
      "quality",
      "preserveAlpha",
      "background",
      ...(value["layers"] === undefined ? [] : ["layers"]),
    ]) &&
    isId(value["documentId"]) &&
    isEffectParameters(value["parameters"]) &&
    isMask(value["mask"]) &&
    (value["layers"] === undefined || isGlowLayers(value["layers"], value["mask"].width, value["mask"].height)) &&
    (value["format"] === "png" || value["format"] === "jpeg") &&
    typeof value["quality"] === "number" &&
    [100, 75, 50].includes(value["quality"]) &&
    typeof value["preserveAlpha"] === "boolean" &&
    Array.isArray(value["background"]) &&
    value["background"].length === 3 &&
    value["background"].every(
      (v: unknown) =>
        typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1,
    )
  );
}

/** 限制圖層數、重複 ID、尺寸與整份文件的筆畫資料量，拒絕額外欄位。 */
export function isGlowLayers(value: unknown, width?: number, height?: number): value is readonly GlowLayer[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_GLOW_LAYERS) return false;
  const ids = new Set<string>();
  let points = 0;
  for (const layer of value) {
    if (!record(layer) || !keys(layer, ["id", "name", "enabled", "parameters", "mask"]) || !isId(layer["id"]) || ids.has(layer["id"]) || !isName(layer["name"]) || typeof layer["enabled"] !== "boolean" || !isEffectParameters(layer["parameters"]) || !isMask(layer["mask"])) return false;
    ids.add(layer["id"]);
    width ??= layer["mask"].width;
    height ??= layer["mask"].height;
    if (layer["mask"].width !== width || layer["mask"].height !== height) return false;
    for (const stroke of layer["mask"].strokes) points += stroke.points.length;
    if (points > 100_000) return false;
  }
  return true;
}

/** 深複製遮罩及參數，不讓預覽、歷史或匯出持有可被後續筆刷修改的資料。 */
export function snapshotGlowLayers(value: unknown): readonly GlowLayer[] {
  if (!isGlowLayers(value)) throw new Error("INVALID_LAYERS");
  return Object.freeze(value.map(layer => Object.freeze({ id: layer.id, name: layer.name, enabled: layer.enabled, parameters: snapshotEffects(layer.parameters), mask: structuredClone(layer.mask) })));
}
