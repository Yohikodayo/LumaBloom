import { Injectable, signal } from "@angular/core";
import type { EffectParameters } from "../../../../shared/contracts/effects";
import type { MaskDocument, GlowLayer } from "../../../../shared/contracts/editor";
import { snapshotGlowLayers } from "../../../../shared/validation/editor";
import { snapshotEffects } from "../../../../shared/validation/effects";
import type { DecodedImage } from "../../../engine/decode/decode-image";
import { RenderEngine } from "../../../engine/render-engine";
import { EngineError } from "../../../engine/errors";
import { record } from "../../../../shared/validation/editor";
import { probeGpu } from "../../../engine/gpu/capabilities";

export interface PreviewFrame {
  readonly original: OffscreenCanvas;
  readonly effect: OffscreenCanvas;
  readonly overlay: OffscreenCanvas;
  readonly width: number;
  readonly height: number;
  readonly revision: number;
}
/** UI 元件只接收已合成畫面，GPU、遮罩像素化與過期工作管理集中在此。 */
@Injectable({ providedIn: "root" })
export class PreviewService {
  readonly capability = signal(probeGpu());
  readonly frame = signal<PreviewFrame | null>(null);
  readonly processing = signal(false);
  readonly error = signal("");
  readonly elapsedMs=signal(0);
  private engine: RenderEngine | null = null;
  private context: WebGL2RenderingContext | null = null;
  private worker: Worker | null = null;
  private revision = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private controller: AbortController | undefined;
  schedule(
    source: DecodedImage,
    parameters: EffectParameters,
    mask: MaskDocument,
    budget: number,
    interactive = false,
    layers?: readonly GlowLayer[],
    selectedLayerId?: string,
  ): void {
    const revision = ++this.revision;
    this.controller?.abort();
    clearTimeout(this.timer);
    const snapshot = snapshotEffects(parameters),
      maskSnapshot = structuredClone(mask),
      abort = new AbortController();
    const layerSnapshots = layers ? snapshotGlowLayers(layers) : undefined;
    this.controller = abort;
    this.processing.set(true);
    this.error.set("");
    this.timer = setTimeout(
      () => {
        void this.render(
          source,
          snapshot,
          maskSnapshot,
          budget,
          revision,
          abort.signal,
          interactive,
          layerSnapshots,
          selectedLayerId,
        );
      },
      interactive ? 35 : 0,
    );
  }
  reset(): void {
    this.revision++;
    clearTimeout(this.timer);
    this.controller?.abort();
    this.release();
    this.frame.set(null);
    this.processing.set(false);
  }
  private release(): void {
    this.engine?.dispose();
    this.context?.getExtension("WEBGL_lose_context")?.loseContext();
    this.engine = null;
    this.context = null;
    this.worker?.terminate();
    this.worker = null;
  }
  private maskPixels(
    mask: MaskDocument,
    scale: number,
    id: number,
    signal: AbortSignal,
  ): Promise<Float32Array<ArrayBuffer>> {
    if (!this.worker)
      this.worker = new Worker(
        new URL("../../../workers/mask.worker", import.meta.url),
        { type: "module" },
      );
    const worker = this.worker;
    return new Promise((resolve, reject) => {
      const abort = (): void => {
        worker.terminate();
        if (this.worker === worker) this.worker = null;
        finish(new EngineError("CANCELLED"));
      };
      const finish = (error?: Error, buffer?: ArrayBuffer): void => {
        signal.removeEventListener("abort", abort);
        worker.onmessage = null;
        worker.onerror = null;
        if (error) reject(error);
        else resolve(new Float32Array(buffer!));
      };
      worker.onmessage = (event: MessageEvent<unknown>) => {
        const data = event.data;
        if (
          record(data) &&
          data["id"] === id &&
          data["buffer"] instanceof ArrayBuffer
        )
          finish(undefined, data["buffer"]);
        else finish(new EngineError("INVALID_MASK"));
      };
      worker.onerror = () => finish(new EngineError("INVALID_MASK"));
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
      else worker.postMessage({ id, mask, scale });
    });
  }
  private async render(
    source: DecodedImage,
    parameters: EffectParameters,
    mask: MaskDocument,
    budget: number,
    revision: number,
    signal: AbortSignal,
    interactive: boolean,
    layers?: readonly GlowLayer[],
    selectedLayerId?: string,
  ): Promise<void> {
    const started=performance.now();
    try {
      if (!this.engine) {
        const gl = new OffscreenCanvas(1, 1).getContext("webgl2", {
          antialias: false,
          depth: false,
          stencil: false,
        });
        if (!gl) throw new EngineError("GPU_UNAVAILABLE");
        this.context = gl;
        this.engine = new RenderEngine(gl);
      }
      const workingBudget = Math.floor(
        (budget - source.residentEstimateBytes) / 2,
      );
      if (workingBudget < 1) throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
      const maxEdge = Math.max(
        1,
        Math.min(
          interactive ? 1024 : 2048,
          Math.floor(Math.sqrt(workingBudget / (layers ? 200 + layers.length * 4 : 180))),
          this.engine.capabilities.maxTextureSize,
        ),
      );
      const image = await source.preview(maxEdge);
      if (signal.aborted || revision !== this.revision) return;
      const scale = Math.min(
        image.width / source.width,
        image.height / source.height,
      );
      const active = layers?.filter(layer => layer.enabled);
      const renderLayers: import("../../../engine/render-engine").RenderLayer[] = [];
      let selectedWeights: Float32Array<ArrayBuffer> | undefined;
      if (active) for (const layer of active) {
        const weights = await this.maskPixels(layer.mask, scale, revision, signal);
        if (signal.aborted || revision !== this.revision) return;
        renderLayers.push({ parameters: layer.parameters, mask: weights });
        if (layer.id === selectedLayerId) selectedWeights = weights;
      }
      const weights = selectedWeights ?? await this.maskPixels(mask, scale, revision, signal);
      if (signal.aborted || revision !== this.revision) return;
      if (weights.length !== image.width * image.height)
        throw new EngineError("INVALID_MASK");
      const output = this.engine.render(image, {
        parameters,
        ...(layers ? { layers: renderLayers } : { mask: weights }),
        pixelScale: scale,
        signal,
        workingBudgetBytes: workingBudget,
      });
      const overlay = new Uint8ClampedArray(output.length);
      for (let i = 0; i < weights.length; i++) {
        overlay[i * 4] = 255;
        overlay[i * 4 + 3] = Math.round((1 - weights[i]!) * 110);
      }
      const stage = (
        pixels: Uint8ClampedArray<ArrayBuffer>,
      ): OffscreenCanvas => {
        const canvas = new OffscreenCanvas(image.width, image.height);
        canvas
          .getContext("2d", { colorSpace: "srgb" })!
          .putImageData(new ImageData(pixels, image.width, image.height), 0, 0);
        return canvas;
      };
      if (!signal.aborted && revision === this.revision) {
        this.frame.set({
          original: stage(new Uint8ClampedArray(image.rgba)),
          effect: stage(output),
          overlay: stage(overlay),
          width: source.width,
          height: source.height,
          revision,
        });
        this.elapsedMs.set(performance.now()-started);
      }
    } catch (error) {
      if (!signal.aborted && revision === this.revision) {
        this.error.set(
          error instanceof EngineError ? error.message : "預覽處理失敗。",
        );
        this.release();
      }
    } finally {
      if (revision === this.revision) this.processing.set(false);
    }
  }
}
