import { MAX_GLOW_LAYERS, type GlowLayer } from "../../../../../shared/contracts/editor";
import { defaultEffects } from "../../../../../shared/defaults/effects";
import { snapshotGlowLayers } from "../../../../../shared/validation/editor";

export interface LayerEditSnapshot {
  readonly layers: readonly GlowLayer[];
  readonly activeLayerId: string;
}
/** 新圖層使用獨立全圖遮罩與預設參數，不複用其他圖層的筆畫。 */
export function createGlowLayer(width: number, height: number, name: string, id = crypto.randomUUID()): GlowLayer {
  return { id, name, enabled: true, parameters: defaultEffects(), mask: { schemaVersion: 1, width, height, strokes: [] } };
}
/** 新增後選取新層；限制資料預算並建立不可變快照供歷史保存。 */
export function appendGlowLayer(state: LayerEditSnapshot, layer: GlowLayer): LayerEditSnapshot {
  if (state.layers.length >= MAX_GLOW_LAYERS) throw new Error("目前最多支援 32 個光效圖層。");
  return { layers: snapshotGlowLayers([...state.layers, layer]), activeLayerId: layer.id };
}
/** 移除選取層後選取相鄰層，保留最後一層以維持面板可編輯。 */
export function removeGlowLayer(state: LayerEditSnapshot): LayerEditSnapshot {
  if (state.layers.length <= 1) throw new Error("至少保留一個光效圖層；可取消勾選以停用全部光效。");
  const index = state.layers.findIndex(layer => layer.id === state.activeLayerId);
  if (index < 0) throw new Error("找不到選取的光效圖層。");
  const layers = state.layers.filter(layer => layer.id !== state.activeLayerId);
  return { layers: snapshotGlowLayers(layers), activeLayerId: layers[Math.min(index, layers.length - 1)]!.id };
}
