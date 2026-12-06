import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  OnDestroy,
  ViewChild,
  computed,
  inject,
  signal,
} from "@angular/core";
import { ValueModelDirective } from "../../share/directives/value-model.directive";
import type { EffectParameters, AdvancedEffects } from "../../../../shared/contracts/effects";
import type {
  GlowLayer,
  MaskDocument,
  MaskStroke,
  OpenedDocument,
  Preset,
} from "../../../../shared/contracts/editor";
import {
  EFFECT_LIMITS,
  defaultEffects,
  defaultAdvanced,
} from "../../../../shared/defaults/effects";
import { isMask, isGlowLayers, snapshotGlowLayers } from "../../../../shared/validation/editor";
import { snapshotEffects } from "../../../../shared/validation/effects";
import { DocumentService } from "../../core/documents/document.service";
import { DesktopApiService } from "../../core/desktop/desktop-api.service";
import { PreviewService } from "../../core/rendering/preview.service";
import type { DecodedImage } from "../../../engine/decode/decode-image";
import { sampleSourceColor } from "../../../engine/decode/sample-color";
import { HistoryStore } from "./state/history.store";
import { PreviewCanvasComponent } from "./canvas/preview-canvas.component";
import { developmentTools } from "../../development-tools";
import { hsvToRgb, rgbToHsv, radiusPercent, radiusPixels, type HsvColor } from "./state/control-values";

import { createGlowLayer, appendGlowLayer, removeGlowLayer, type LayerEditSnapshot as EditSnapshot } from "./state/layers";
type ParameterKey =
  "threshold" | "softKnee" | "radiusPx" | "intensity" | "exposureEv";

/** 單張非破壞式編輯器，檢視設定不進入編輯歷史或匯出快照。 */
@Component({
  selector: "lumabloom-editor",
  standalone: true,
  imports: [ValueModelDirective, PreviewCanvasComponent],
  templateUrl: "./editor.component.html",
  styleUrl: "./editor.component.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EditorComponent implements OnDestroy {
  readonly preview = inject(PreviewService);
  readonly desktop = inject(DesktopApiService);
  private readonly documents = inject(DocumentService);
  @ViewChild("exportDialog")
  private exportDialog!: ElementRef<HTMLDialogElement>;
  readonly parameters = signal<EffectParameters>(defaultEffects());
  readonly mask = signal<MaskDocument>({
    schemaVersion: 1,
    width: 1,
    height: 1,
    strokes: [],
  });
  readonly layers = signal<readonly GlowLayer[]>([createGlowLayer(1, 1, "光效 1")]);
  readonly activeLayerId = signal(this.layers()[0]!.id);
  private layerNumber = 1;
  selectLayer(id: string): void {
    if (id === this.activeLayerId() || this.exporting() || this.busy()) return;
    this.commitPending();
    this.syncActiveLayer();
    if (!this.layers().some(layer => layer.id === id)) return;
    this.activeLayerId.set(id);
    this.loadActiveLayer();
    this.refresh();
  }
  addLayer(): void {
    if (!this.hasSource() || this.exporting() || this.busy()) return;
    this.commitPending();
    this.begin();
    try {
      const mask = this.mask();
      this.applyLayerState(appendGlowLayer(this.snapshot(), createGlowLayer(mask.width, mask.height, `光效 ${++this.layerNumber}`)));
      this.commit();
    } catch (error) { this.before = null; this.fail(error); }
  }
  removeLayer(): void {
    if (this.layers().length <= 1 || this.exporting() || this.busy()) return;
    this.commitPending();
    this.begin();
    this.applyLayerState(removeGlowLayer(this.snapshot()));
    this.commit();
  }
  setLayerEnabled(id: string, enabled: boolean): void {
    if (this.exporting() || this.busy()) return;
    this.commitPending();
    this.begin();
    this.syncActiveLayer();
    this.layers.update(layers => layers.map(layer => layer.id === id ? { ...layer, enabled } : layer));
    this.commit();
  }
  readonly info = signal<{
    width: number;
    height: number;
    format: string;
    alpha: boolean;
  } | null>(null);
  readonly mode = signal<"effect" | "original" | "compare">("effect");
  readonly busy = signal(false);
  readonly exporting = signal(false);
  readonly cancelling = signal(false);
  readonly error = signal("");
  readonly status = signal("匯入一張 JPEG 或 PNG 開始編輯。");
  readonly progress = signal(0);
  readonly ready = signal(false);
  readonly dirty = signal(false);
  readonly historyVersion = signal(0);
  readonly presets = signal<readonly Preset[]>([]);
  readonly selectedPreset = signal("");
  readonly hasSource = computed(() => this.info() !== null);
  readonly editing = signal(false);
  readonly showOverlay = signal(false);
  readonly development = developmentTools.enabled;
  readonly diagnostic = signal("");
  readonly hasDocument = signal(false);
  readonly advanced = computed(() => this.parameters().advanced ?? defaultAdvanced());
  readonly picking = signal(false);
  readonly advancedFields = [
    { key: "hazeAmount", label: "霧化增強", min: 0, max: 100, scale: 100, unit: "%", step: 1 },
    { key: "dispersionAmount", label: "色散", min: 0, max: 100, scale: 100, unit: "%", step: 1 },
    { key: "rotationDeg", label: "旋轉", min: -180, max: 180, scale: 1, unit: "°", step: 1 },
    { key: "streakDetail", label: "條紋細節", min: 0, max: 100, scale: 100, unit: "%", step: 1 },
  ] as const;
  setGlowMode(mode: AdvancedEffects["mode"]): void {
    this.begin();
    this.parameters.update(p => ({ ...p, advanced: { ...this.advanced(), mode } }));
    this.commit();
  }
  changeAdvanced(key: Exclude<keyof AdvancedEffects, "mode">, value: number): void {
    if (!Number.isFinite(value)) return;
    const field = this.advancedFields.find(f => f.key === key)!;
    this.begin();
    this.parameters.update(p => ({ ...p, advanced: { ...this.advanced(), [key]: Math.max(field.min, Math.min(field.max, value)) / field.scale } }));
    this.refresh(true);
    this.markDirty();
  }
  startPicking(): void {
    this.editing.set(false);
    this.picking.update(value => !value);
    this.status.set(this.picking() ? "點選照片取得原圖色彩；不取光效或遮罩疊色。" : "已取消取色。");
  }
  async pickColor(point: { x: number; y: number }): Promise<void> {
    const source = this.source;
    if (!source || this.exporting() || !this.picking()) return;
    this.picking.set(false);
    try {
      const hex = await sampleSourceColor(source, point);
      if (this.source !== source || this.exporting()) return;
      if (!hex) { this.status.set("透明像素沒有可用色彩，請改選可見區域。"); return; }
      this.changeTint(hex);
      if (this.parameters().colorize.amount === 0) this.changeColorAmount(1);
      this.commit();
      this.status.set(`已取得原圖色彩 ${hex.toUpperCase()}，可復原此操作。`);
    } catch (error) { this.fail(error); }
  }
  private readonly hsvDraft = signal<HsvColor | null>(null);
  readonly tintHsv = computed(() => {
    const value = rgbToHsv(this.parameters().colorize.rgb);
    return value.s === 0 && this.hsvDraft() ? { ...value, h: this.hsvDraft()!.h } : value;
  });
  readonly hsvFields = [
    { key: "h", label: "色相", max: 360, unit: "°" },
    { key: "s", label: "飽和度", max: 100, unit: "%" },
    { key: "v", label: "亮度", max: 100, unit: "%" },
  ] as const;
  radiusUnit: "percent" | "px" = "percent";
  readonly fields: readonly {
    key: ParameterKey;
    label: string;
    unit: string;
    min: number;
    max: number;
    step: number;
  }[] = [
    {
      key: "intensity",
      label: "光效強度",
      unit: "×",
      ...EFFECT_LIMITS.intensity,
    },
    {
      key: "threshold",
      label: "發光亮度門檻",
      unit: "",
      ...EFFECT_LIMITS.threshold,
    },
    {
      key: "softKnee",
      label: "門檻柔和過渡",
      unit: "",
      ...EFFECT_LIMITS.softKnee,
    },
    {
      key: "radiusPx",
      label: "光暈半徑",
      unit: "px",
      ...EFFECT_LIMITS.radiusPx,
    },
    {
      key: "exposureEv",
      label: "光效曝光",
      unit: "EV",
      ...EFFECT_LIMITS.exposureEv,
    },
  ];
  brushTool: "paint" | "erase" = "erase";
  brushDiameter = 100;
  brushHardness = 0.5;
  presetName = "";
  tint = "#ffffff";
  private tintAmount = 1;
  /** 百分比只作檢視換算，快照與預設集仍使用原始倍率／原圖像素。 */
  controlValue(key: ParameterKey, value = this.parameters()[key]): number {
    if (key === "intensity") return Number((value * 100).toFixed(3));
    if (key === "radiusPx" && this.radiusUnit === "percent") {
      const image = this.info();
      return image ? Number(radiusPercent(value, image.width, image.height).toFixed(3)) : 0;
    }
    return value;
  }
  controlUnit(key: ParameterKey, unit: string): string {
    return key === "intensity" || (key === "radiusPx" && this.radiusUnit === "percent") ? "%" : unit;
  }
  changeControl(key: ParameterKey, value: number): void {
    if (key === "intensity") value /= 100;
    if (key === "radiusPx" && this.radiusUnit === "percent") {
      const image = this.info();
      if (!image) return;
      value = radiusPixels(value, image.width, image.height);
    }
    this.change(key, value);
  }
  toggleTint(enabled: boolean): void {
    if (!enabled && this.parameters().colorize.amount > 0) this.tintAmount = this.parameters().colorize.amount;
    this.changeColorAmount(enabled ? this.tintAmount : 0);
    this.commit();
  }
  changeHsv(key: keyof HsvColor, value: number): void {
    if (!Number.isFinite(value)) return;
    const hsv = { ...this.tintHsv(), [key]: Math.max(0, Math.min(key === "h" ? 360 : 100, value)) };
    const rgb = hsvToRgb(hsv);
    this.changeTint("#" + rgb.map(v => Math.round(v * 255).toString(16).padStart(2, "0")).join(""));
    this.hsvDraft.set(hsv);
  }
  setBrushSize(value: number): void {
    this.brushDiameter = Number.isFinite(value)
      ? Math.max(1, Math.min(8192, value))
      : 100;
  }
  exportFormat: "png" | "jpeg" = "png";
  quality: 100 | 75 | 50 = 100;
  preserveAlpha = true;
  background = "#000000";
  private source: DecodedImage | null = null;
  private document: OpenedDocument | null = null;
  private budget = 256 * 1024 * 1024;
  private history = new HistoryStore<EditSnapshot>(32 * 1024 * 1024);
  private before: EditSnapshot | null = null;
  private exportId = "";
  private exported = "";
  private exportSnapshot = "";
  private cleanup: (() => void)[] = [];
  constructor() {
    this.cleanup.push(
      this.desktop.onStatus((status) => {
        this.exportId = status.id;
        this.status.set(status.message);
        this.progress.set(status.progress);
        if (status.state !== "running") {
          this.exporting.set(false);
          this.cancelling.set(false);
          this.exportId = "";
          if (status.state === "completed") {
            this.exported = this.exportSnapshot;
            this.markDirty();
          }
        }
      }),
      this.desktop.onExportRequested(() => this.openExport()),
    );
    void this.loadPresets().finally(() => this.ready.set(true));
  }
  ngOnDestroy(): void {
    this.cleanup.forEach((fn) => fn());
    this.preview.reset();
    this.source?.dispose();
  }
  async open(): Promise<void> {
    this.picking.set(false);
    this.busy.set(true);
    this.error.set("");
    try {
      const opened = await this.documents.open();
      if (!opened) return;
      const previous = this.source,
        previousDocument = this.document;
      this.preview.reset();
      this.source = opened.source;
      this.document = opened.document;
      this.budget = opened.document.resourceBudgetBytes;
      this.hasDocument.set(true);
      this.history = new HistoryStore(
        Math.floor(Math.min(64 * 1024 * 1024, this.budget / 16)),
      );
      this.parameters.set(defaultEffects());
      this.mask.set({
        schemaVersion: 1,
        width: this.source.width,
        height: this.source.height,
        strokes: [],
      });
      this.initializeLayers();
      this.info.set({
        width: this.source.width,
        height: this.source.height,
        format: this.source.metadata.format.toUpperCase(),
        alpha: this.source.metadata.hasAlpha,
      });
      this.before = null;
      this.exported = this.signature();
      this.historyVersion.update((v) => v + 1);
      this.mode.set("effect");
      this.editing.set(false);
      this.markDirty();
      this.refresh();
      this.status.set(
        this.source.metadata.color === "icc"
          ? "已依 RGB ICC 描述檔轉為 sRGB；原圖保持不變，輸出不保留來源 ICC／EXIF。"
          : "來源影像保持不變；輸出為 8-bit sRGB，不保留 ICC／EXIF。",
      );
      if (previous && previousDocument)
        await this.documents.close(previousDocument, previous);
      else previous?.dispose();
    } catch (error) {
      this.fail(error);
    } finally {
      this.busy.set(false);
    }
  }
  begin(): void {
    if (!this.before) this.before = this.snapshot();
  }
  change(key: ParameterKey, value: number): void {
    if (!Number.isFinite(value)) return;
    const limits = EFFECT_LIMITS[key];
    this.begin();
    this.parameters.update((p) => ({
      ...p,
      [key]: Math.max(limits.min, Math.min(limits.max, value)),
    }));
    this.refresh(true);
    this.markDirty();
  }
  commit(): void {
    if (this.before && JSON.stringify(this.before.layers) !== this.signature()) {
      try {
        this.history.assertSize(this.snapshot());
        this.history.push(this.before);
      } catch (error) {
        this.applyLayerState(this.before);
        this.fail(error);
      }
    }
    this.before = null;
    this.syncActiveLayer();
    this.historyVersion.update((v) => v + 1);
    this.markDirty();
    this.refresh();
  }
  reset(): void {
    this.picking.set(false);
    this.begin();
    this.parameters.set(defaultEffects());
    this.tint = "#ffffff";
    this.hsvDraft.set(null);
    this.commit();
  }
  changeTint(value: string): void {
    this.hsvDraft.set(null);
    this.begin();
    this.tint = value;
    this.parameters.update((p) => ({
      ...p,
      colorize: { ...p.colorize, rgb: this.rgb(value) },
    }));
    this.refresh(true);
    this.markDirty();
  }
  changeColorAmount(value: number): void {
    if (!Number.isFinite(value)) return;
    this.begin();
    this.parameters.update((p) => ({
      ...p,
      colorize: { ...p.colorize, amount: Math.max(0, Math.min(1, value)) },
    }));
    this.refresh(true);
    this.markDirty();
  }
  addStroke(stroke: MaskStroke): void {
    const next = { ...this.mask(), strokes: [...this.mask().strokes, stroke] };
    if (!isMask(next) || !isGlowLayers(this.currentLayers(next))) {
      this.error.set("遮色片資料超過目前編輯預算。");
      this.refresh();
      return;
    }
    this.begin();
    this.mask.set(next);
    this.commit();
  }
  draft(stroke: MaskStroke | null): void {
    this.refresh(
      true,
      stroke
        ? { ...this.mask(), strokes: [...this.mask().strokes, stroke] }
        : undefined,
    );
  }
  undo(): void {
    this.commitPending();
    const value = this.history.undo(this.snapshot());
    if (value) this.restore(value);
  }
  redo(): void {
    this.commitPending();
    const value = this.history.redo(this.snapshot());
    if (value) this.restore(value);
  }
  canUndo(): boolean {
    this.historyVersion();
    return this.history.canUndo;
  }
  canRedo(): boolean {
    this.historyVersion();
    return this.history.canRedo;
  }
  applyPreset(id: string): void {
    const preset = this.presets().find((p) => p.id === id);
    if (!preset) return;
    this.begin();
    this.parameters.set(snapshotEffects(preset.parameters));
    this.commit();
    this.selectedPreset.set(id);
    this.syncTint();
  }
  async savePreset(): Promise<void> {
    try {
      await this.desktop.savePreset(
        this.presetName,
        snapshotEffects(this.parameters()),
      );
      this.presetName = "";
      await this.loadPresets();
    } catch (error) {
      this.fail(error);
    }
  }
  async deletePreset(): Promise<void> {
    try {
      await this.desktop.deletePreset(this.selectedPreset());
      await this.loadPresets();
      this.selectedPreset.set("");
    } catch (error) {
      this.fail(error);
    }
  }
  removablePreset(): boolean {
    return this.presets().some(
      (p) => p.id === this.selectedPreset() && !p.builtin,
    );
  }
  openExport(): void {
    this.picking.set(false);
    if (this.document && !this.exporting()) {
      this.commitPending();
      this.exportDialog.nativeElement.showModal();
    }
  }
  async startExport(): Promise<void> {
    this.exportDialog.nativeElement.close();
    if (!this.document) return;
    this.error.set("");
    this.exporting.set(true);
    this.progress.set(0);
    this.exportSnapshot = this.signature();
    try {
      const id = await this.desktop.startExport({
        documentId: this.document.id,
        parameters: snapshotEffects(this.parameters()),
        mask: structuredClone(this.mask()),
        layers: snapshotGlowLayers(this.currentLayers()),
        format: this.exportFormat,
        quality: Number(this.quality) as 100 | 75 | 50,
        preserveAlpha: this.preserveAlpha,
        background: this.rgb(this.background),
      });
      if (id) this.exportId = id;
      else this.exporting.set(false);
    } catch (error) {
      this.exporting.set(false);
      this.fail(error);
    }
  }
  async cancelExport(): Promise<void> {
    if (!this.exportId) return;
    this.cancelling.set(true);
    try {
      await this.desktop.cancelExport(this.exportId);
    } catch (error) {
      this.cancelling.set(false);
      this.fail(error);
    }
  }
  rebuild(): void {
    this.preview.reset();
    this.refresh();
  }
  @HostListener("document:keydown", ["$event"]) key(
    event: KeyboardEvent,
  ): void {
    if (event.key === "Escape" && this.picking()) {
      this.picking.set(false);
      this.status.set("已取消取色。");
      event.preventDefault();
      return;
    }
    if (
      (event.metaKey || event.ctrlKey) &&
      event.key.toLowerCase() === "z" &&
      !(event.target instanceof HTMLInputElement) &&
      !this.exporting()
    ) {
      event.preventDefault();
      if (event.shiftKey) this.redo();
      else this.undo();
    }
  }
  async validateEngine(large = false): Promise<void> {
    this.diagnostic.set(
      JSON.stringify(await developmentTools.validate(large), null, 2),
    );
  }
  /** 僅供沒有桌面橋接的開發瀏覽器驗證，不能作為已授權的匯出文件。 */
  async loadSynthetic(): Promise<void> {
    if (!this.development || this.desktop.available || this.source) return;
    this.source=await this.documents.decode(await developmentTools.createSynthetic(),this.budget);
    const {width,height}=this.source;
    this.mask.set({ schemaVersion: 1, width, height, strokes: [] });
    this.initializeLayers();
    this.info.set({ width, height, format: "合成測試影像", alpha: false });
    this.exported = this.signature();
    this.refresh();
    this.status.set("開發合成影像，未授權任何本機檔案或匯出目的地。");
  }
  private currentLayers(mask?: MaskDocument): readonly GlowLayer[] {
    return this.layers().map(layer => layer.id === this.activeLayerId()
      ? { ...layer, parameters: snapshotEffects(this.parameters()), mask: mask ?? this.mask() } : layer);
  }
  private syncActiveLayer(): void { this.layers.set(this.currentLayers()); }
  private initializeLayers(): void {
    const { width, height } = this.mask();
    const layer = createGlowLayer(width, height, "光效 1");
    this.layerNumber = 1;
    this.layers.set([layer]);
    this.activeLayerId.set(layer.id);
    this.loadActiveLayer();
  }
  private loadActiveLayer(): void {
    const layer = this.layers().find(value => value.id === this.activeLayerId())!;
    this.parameters.set(snapshotEffects(layer.parameters));
    this.mask.set(structuredClone(layer.mask));
    this.editing.set(false);
    this.picking.set(false);
    this.selectedPreset.set("");
    this.syncTint();
  }
  private applyLayerState(state: EditSnapshot): void {
    this.layers.set(state.layers);
    this.activeLayerId.set(state.activeLayerId);
    this.loadActiveLayer();
  }
  private snapshot(): EditSnapshot {
    return { layers: snapshotGlowLayers(this.currentLayers()), activeLayerId: this.activeLayerId() };
  }
  private signature(): string { return JSON.stringify(this.currentLayers()); }
  private markDirty(): void {
    const dirty = this.signature() !== this.exported;
    this.dirty.set(dirty);
    void this.desktop.setDirty(dirty).catch((error) => this.fail(error));
  }
  private refresh(interactive = false, mask?: MaskDocument): void {
    if (!isGlowLayers(this.currentLayers(mask))) {
      this.error.set("圖層或筆畫資料超過目前編輯預算。");
      return;
    }
    if (this.source)
      this.preview.schedule(
        this.source,
        this.parameters(),
        mask ?? this.mask(),
        this.budget,
        interactive,
        this.currentLayers(mask),
        this.activeLayerId(),
      );
  }
  private restore(value: EditSnapshot): void {
    this.applyLayerState(value);
    this.historyVersion.update((v) => v + 1);
    this.syncTint();
    this.markDirty();
    this.refresh();
  }
  private commitPending(): void {
    if (this.before) this.commit();
  }
  private async loadPresets(): Promise<void> {
    if (!this.desktop.available) return;
    try {
      this.presets.set(await this.desktop.presets());
    } catch (error) {
      this.fail(error);
    }
  }
  private rgb(hex: string): readonly [number, number, number] {
    return [
      parseInt(hex.slice(1, 3), 16) / 255,
      parseInt(hex.slice(3, 5), 16) / 255,
      parseInt(hex.slice(5, 7), 16) / 255,
    ];
  }
  private syncTint(): void {
    this.hsvDraft.set(null);
    this.tint =
      "#" +
      this.parameters()
        .colorize.rgb.map((v) =>
          Math.round(v * 255)
            .toString(16)
            .padStart(2, "0"),
        )
        .join("");
  }
  private fail(error: unknown): void {
    this.error.set(error instanceof Error ? error.message : "操作失敗。");
  }
}
