import type { EffectParameters } from "./effects";

/** 筆畫以方向正規化後的原圖左上角為原點，所有座標與半徑均為原圖像素。 */
export interface MaskStroke {
  readonly tool: "paint" | "erase";
  readonly radiusPx: number;
  readonly hardness: number;
  readonly points: readonly { readonly x: number; readonly y: number }[];
}
export interface MaskDocument {
  readonly schemaVersion: 1;
  readonly width: number;
  readonly height: number;
  readonly strokes: readonly MaskStroke[];
}
export interface Preset {
  readonly id: string;
  readonly name: string;
  readonly builtin: boolean;
  readonly schemaVersion: 1;
  readonly parameters: EffectParameters;
}
export interface OpenedDocument {
  readonly id: string;
  readonly encodedBytes: number;
  readonly resourceBudgetBytes: number;
}
/** 每層獨立效果與原圖座標遮罩，所有啟用圖層都從同一來源擷取光源。 */
export interface GlowLayer {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly parameters: EffectParameters;
  readonly mask: MaskDocument;
}
export const MAX_GLOW_LAYERS = 32;
export interface ExportRequest {
  readonly documentId: string;
  readonly parameters: EffectParameters;
  readonly mask: MaskDocument;
  readonly format: "png" | "jpeg";
  readonly quality: 100 | 75 | 50;
  readonly preserveAlpha: boolean;
  readonly background: readonly [number, number, number];
  /** 未提供時相容既有單層契約；提供時使用完整圖層快照。 */
  readonly layers?: readonly GlowLayer[];
}
export interface ExportStatus {
  readonly id: string;
  readonly state: "running" | "completed" | "cancelled" | "failed";
  readonly progress: number;
  readonly message: string;
}
/** 固定桌面動作，不接受任意通道、路徑或腳本。 */
export const EDITOR_CHANNELS = {
  open: "document:open",
  read: "document:read",
  close: "document:close",
  dirty: "editor:dirty",
  listPresets: "preset:list",
  savePreset: "preset:save",
  deletePreset: "preset:delete",
  export: "export:start",
  cancel: "export:cancel",
} as const;
