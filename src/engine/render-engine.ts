import type { EffectParameters } from "../../shared/contracts/effects";
import { snapshotEffects } from "../../shared/validation/effects";
import { EngineError } from "./errors";
import { inspectGpu, type GpuCapabilities } from "./gpu/capabilities";
import { createProgram } from "./gpu/shader-program";
import {
  BLUR,
  COMPOSITE,
  DOWNSAMPLE,
  LINEARIZE,
  THRESHOLD,
  FINISH_LAYERS,
} from "./gpu/shader-sources";
import {
  checkedPixelCount,
  estimateRenderTileBytes,
} from "./tiles/tile-planner";
import { bloomGeometry } from "./tiles/bloom-geometry";
import { defaultAdvanced } from "../../shared/defaults/effects";
import { MAX_GLOW_LAYERS } from "../../shared/contracts/editor";

/** 已啟用圖層的工作快照；每層權重由自身原圖座標遮罩衍生。 */
export interface RenderLayer {
  readonly parameters: EffectParameters;
  readonly mask?: Float32Array<ArrayBuffer>;
}

/** 已正規化至 8-bit sRGB 的非預乘 RGBA；資料列順序為左上至右下。 */
export interface PixelImage {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array<ArrayBuffer> | Uint8ClampedArray<ArrayBuffer>;
}
/** alpha 與背景政策同時供預覽與完整解析度匯出使用。 */
export interface RenderOptions {
  /** 受控工作階段通知，不包含影像或路徑。 */
  readonly onPhase?: (phase: "plan" | "bright" | "blur" | "compose") => void;
  /** 僅讀回此輸入區域內的有效中心；重疊區只參與光效運算。 */
  readonly outputRect?: import("./tiles/tile-planner").PixelRect;
  readonly parameters: EffectParameters;
  readonly mask?: Float32Array<ArrayBuffer>;
  readonly pixelScale?: number;
  readonly preserveAlpha?: boolean;
  readonly background?: readonly [number, number, number];
  readonly signal?: AbortSignal;
  readonly workingBudgetBytes: number;
  readonly layers?: readonly RenderLayer[];
}
/** 全圖對齊的線性浮點低解析度影像。 */
export interface FloatImage { readonly width: number; readonly height: number; readonly rgba: Float32Array<ArrayBuffer>; }
interface Target {
  readonly texture: WebGLTexture;
  readonly framebuffer: WebGLFramebuffer;
  readonly width: number;
  readonly height: number;
}
type Uniform =
  | number
  | boolean
  | readonly [number, number]
  | readonly [number, number, number];

/**
 * 獨立 WebGL 2 三尺度 Bloom。使用專屬 context；不與其他繪圖器共用 GL 狀態。
 * 同步處理單一受預算限制的區塊，跨區塊取消與排程由 tile renderer 負責。
 */
export class RenderEngine {
  readonly capabilities: GpuCapabilities;
  private readonly programs = new Map<string, WebGLProgram>();
  private readonly vertexArray: WebGLVertexArrayObject;
  private disposed = false;
  private contextLost = false;
  private readonly onLost = (event: Event): void => {
    event.preventDefault();
    this.contextLost = true;
  };

  constructor(private readonly gl: WebGL2RenderingContext) {
    const capability = inspectGpu(gl);
    if (!capability.ok) throw new EngineError("GPU_UNAVAILABLE");
    this.capabilities = capability.value;
    const array = gl.createVertexArray();
    if (!array) throw new EngineError("GPU_ALLOCATION_FAILED");
    this.vertexArray = array;
    try {
      for (const [name, source] of Object.entries({
        linearize: LINEARIZE,
        threshold: THRESHOLD,
        downsample: DOWNSAMPLE,
        blur: BLUR,
        composite: COMPOSITE,
        finishLayers: FINISH_LAYERS,
      })) {
        this.programs.set(name, createProgram(gl, source));
      }
      gl.canvas.addEventListener("webglcontextlost", this.onLost);
    } catch (error) {
      this.dispose();
      throw error;
    }
  }

  /** 輸入半徑採原圖像素，pixelScale 為目前工作像素／原圖像素。結果仍是非預乘 8-bit sRGB。 */
  render(
    image: PixelImage,
    options: RenderOptions,
  ): Uint8ClampedArray<ArrayBuffer> {
    if (options.layers !== undefined) return this.renderLayers(image, options);
    return this.draw(image, options) as Uint8ClampedArray<ArrayBuffer>;
  }

  /** GPU 逐層擷取未裁切的線性光效，Float32 累加後只合成／編碼一次原圖。 */
  private renderLayers(image: PixelImage, options: RenderOptions): Uint8ClampedArray<ArrayBuffer> {
    this.check(options.signal);
    const count = checkedPixelCount(image.width, image.height), layers = options.layers!;
    if (!(image.rgba instanceof Uint8Array || image.rgba instanceof Uint8ClampedArray) || image.rgba.length !== count * 4)
      throw new EngineError("INVALID_IMAGE");
    if (!Array.isArray(layers) || layers.length > MAX_GLOW_LAYERS || options.mask)
      throw new EngineError("INVALID_EFFECT_PARAMETERS");
    if (estimateRenderTileBytes(image.width, image.height, this.outputRegion(image, options), layers.map(layer => layer.parameters), undefined, options.pixelScale) > options.workingBudgetBytes)
      throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
    const rect = this.outputRegion(image, options);
    const total = new Float32Array(rect.width * rect.height * 4);
    for (const layer of layers as readonly RenderLayer[]) {
      if (!layer || typeof layer !== "object") throw new EngineError("INVALID_EFFECT_PARAMETERS");
      const parameters = snapshotEffects(layer.parameters);
      if (layer.mask && (!(layer.mask instanceof Float32Array) || layer.mask.length !== count || layer.mask.some(v => !Number.isFinite(v) || v < 0 || v > 1)))
        throw new EngineError("INVALID_MASK");
      if (parameters.intensity === 0) continue;
      const light = this.draw(image, { ...options, layers: undefined, parameters, mask: layer.mask }, true) as Float32Array<ArrayBuffer>;
      for (let i = 0; i < total.length; i++) total[i] = total[i]! + light[i]!;
    }
    const cropped = new Uint8ClampedArray(rect.width * rect.height * 4);
    for (let y = 0; y < rect.height; y++) cropped.set(image.rgba.subarray(((rect.y + y) * image.width + rect.x) * 4, ((rect.y + y) * image.width + rect.x + rect.width) * 4), y * rect.width * 4);
    return this.draw({ width: rect.width, height: rect.height, rgba: cropped }, { ...options, layers: undefined, outputRect: undefined }, false, total) as Uint8ClampedArray<ArrayBuffer>;
  }

  private draw(image: PixelImage, options: RenderOptions, glowOnly = false, linearGlow?: Float32Array<ArrayBuffer>): Uint8ClampedArray<ArrayBuffer> | Float32Array<ArrayBuffer> {
    this.check(options.signal);
    const count = checkedPixelCount(image.width, image.height);
    if (
      !(
        image.rgba instanceof Uint8Array ||
        image.rgba instanceof Uint8ClampedArray
      ) ||
      image.rgba.length !== count * 4
    )
      throw new EngineError("INVALID_IMAGE");
    let parameters: EffectParameters;
    try {
      parameters = snapshotEffects(options.parameters);
    } catch {
      throw new EngineError("INVALID_EFFECT_PARAMETERS");
    }
    const rect = this.outputRegion(image, options);
    const advanced = parameters.advanced ?? defaultAdvanced();
    const geometry = bloomGeometry(parameters.radiusPx, options.pixelScale ?? 1, advanced);
    const { radius, scale } = geometry;
    const background = options.background ?? [0, 0, 0];
    if (
      background.length !== 3 ||
      background.some((v) => !Number.isFinite(v) || v < 0 || v > 1)
    )
      throw new EngineError("INVALID_EFFECT_PARAMETERS");
    if (
      !Number.isSafeInteger(options.workingBudgetBytes) ||
      options.workingBudgetBytes <
        (linearGlow ? count * 96 : estimateRenderTileBytes(image.width, image.height, rect, glowOnly ? [parameters] : undefined, parameters, options.pixelScale)) ||
      image.width >
        Math.min(
          this.capabilities.maxTextureSize,
          this.capabilities.maxViewportWidth,
        ) ||
      image.height >
        Math.min(
          this.capabilities.maxTextureSize,
          this.capabilities.maxViewportHeight,
        )
    )
      throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
    if (
      options.mask &&
      (!(options.mask instanceof Float32Array) ||
        options.mask.length !== count ||
        options.mask.some((v) => !Number.isFinite(v) || v < 0 || v > 1))
    )
      throw new EngineError("INVALID_MASK");
    const gl = this.gl;
    const textures: WebGLTexture[] = [];
    const framebuffers: WebGLFramebuffer[] = [];
    const attachments = new Map<WebGLTexture, WebGLFramebuffer>();
    try {
      gl.bindVertexArray(this.vertexArray);
      gl.disable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.SCISSOR_TEST);
      gl.disable(gl.DITHER);
      gl.colorMask(true, true, true, true);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      const source = this.texture(
        image.width,
        image.height,
        gl.RGBA8,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        image.rgba,
        textures,
      );
      const mask = this.texture(
        image.width,
        image.height,
        gl.R32F,
        gl.RED,
        gl.FLOAT,
        options.mask ?? new Float32Array(count).fill(1),
        textures,
      );
      const allocate = (w: number, h: number, byte = false): Target => {
        const texture = this.texture(
          w,
          h,
          byte ? gl.RGBA8 : gl.RGBA16F,
          gl.RGBA,
          byte ? gl.UNSIGNED_BYTE : gl.HALF_FLOAT,
          null,
          textures,
        );
        const framebuffer = gl.createFramebuffer();
        if (!framebuffer) throw new EngineError("GPU_ALLOCATION_FAILED");
        framebuffers.push(framebuffer);
        attachments.set(texture, framebuffer);
        gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.framebufferTexture2D(
          gl.FRAMEBUFFER,
          gl.COLOR_ATTACHMENT0,
          gl.TEXTURE_2D,
          texture,
          0,
        );
        if (
          gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE
        )
          throw new EngineError("GPU_ALLOCATION_FAILED");
        return { texture, framebuffer, width: w, height: h };
      };
      const release = (texture: WebGLTexture): void => {
        const framebuffer = attachments.get(texture);
        if (framebuffer) {
          gl.deleteFramebuffer(framebuffer);
          framebuffers.splice(framebuffers.indexOf(framebuffer), 1);
          attachments.delete(texture);
        }
        gl.deleteTexture(texture);
        const index = textures.indexOf(texture);
        if (index >= 0) textures.splice(index, 1);
      };
      const base = allocate(image.width, image.height);
      this.pass("linearize", base, { source });
      let output: Target;
      if (linearGlow) {
        const combined = this.texture(image.width, image.height, gl.RGBA32F, gl.RGBA, gl.FLOAT, linearGlow, textures);
        output = allocate(image.width, image.height, true);
        this.pass("finishLayers", output, { source: base.texture, original: source, glow: combined }, { preserveAlpha: options.preserveAlpha ?? true, background });
      } else {
      const bright = allocate(image.width, image.height);
      this.pass(
        "threshold",
        bright,
        { source: base.texture, mask },
        { threshold: parameters.threshold, softKnee: parameters.softKnee },
      );
      if (glowOnly) { release(source); release(mask); release(base.texture); }
      const levels = [bright];
      const offset = Math.log2(scale), levelCount = offset + (advanced.hazeAmount > 0 ? 4 : 3);
      for (let i = 1; i < levelCount; i++) {
        const previous = levels[i - 1]!;
        const next = allocate(
          Math.ceil(previous.width / 2),
          Math.ceil(previous.height / 2),
        );
        this.pass("downsample", next, { source: previous.texture });
        levels.push(next);
        if (i <= offset) release(previous.texture);
      }
      const angle = advanced.rotationDeg * Math.PI / 180;
      const streak = advanced.mode === "streak";
      const blurred = levels.slice(offset).map((level) => {
        this.check(options.signal);
        const horizontal = allocate(level.width, level.height);
        const vertical = allocate(level.width, level.height);
        this.pass(
          "blur",
          horizontal,
          { source: level.texture },
          { direction: streak ? [Math.cos(angle), Math.sin(angle)] : [1, 0], radius, dispersion: advanced.dispersionAmount },
        );
        this.pass(
          "blur",
          vertical,
          { source: horizontal.texture },
          { direction: streak ? [-Math.sin(angle), Math.cos(angle)] : [0, 1], radius: streak ? geometry.narrow : radius, dispersion: advanced.dispersionAmount },
        );
        return vertical;
      });
      output = allocate(rect.width, rect.height, !glowOnly);
      this.pass(
        "composite",
        output,
        {
          source: glowOnly ? blurred[0]!.texture : base.texture,
          original: glowOnly ? blurred[0]!.texture : source,
          bloom0: blurred[0]!.texture,
          bloom1: blurred[1]!.texture,
          bloom2: blurred[2]!.texture,
          haze: (blurred[3] ?? blurred[2])!.texture,
        },
        {
          intensity: parameters.intensity,
          exposureEv: parameters.exposureEv,
          tint: parameters.colorize.rgb,
          colorAmount: parameters.colorize.amount,
          preserveAlpha: options.preserveAlpha ?? true,
          background,
          radius,
          glowOnly,
          bloomScale: scale,
          outputOrigin: [rect.x, rect.y],
          hazeAmount: advanced.hazeAmount,
        },
      );
      }
      this.check(options.signal);
      const pixels = glowOnly ? new Float32Array(rect.width * rect.height * 4) : new Uint8Array(rect.width * rect.height * 4);
      gl.readPixels(
        0,
        0,
        rect.width,
        rect.height,
        gl.RGBA,
        glowOnly ? gl.FLOAT : gl.UNSIGNED_BYTE,
        pixels,
      );
      if (gl.getError() !== gl.NO_ERROR) throw new EngineError("RENDER_FAILED");
      return glowOnly ? pixels as Float32Array<ArrayBuffer> : new Uint8ClampedArray(pixels.buffer);
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindVertexArray(null);
      gl.useProgram(null);
      for (const framebuffer of framebuffers) gl.deleteFramebuffer(framebuffer);
      for (const texture of textures) gl.deleteTexture(texture);
    }
  }

  /** 逐塊建立全圖對齊的亮部金字塔，不需要模糊重疊區。 */
  prepareBright(image: PixelImage, options: RenderOptions, scale: number): FloatImage {
    if (!Number.isInteger(Math.log2(scale)) || scale < 1) throw new EngineError("INVALID_EFFECT_PARAMETERS");
    const parameters = snapshotEffects(options.parameters);
    const count = checkedPixelCount(image.width, image.height);
    if (image.rgba.length !== count * 4) throw new EngineError("INVALID_IMAGE");
    if (options.mask && (options.mask.length !== count || options.mask.some(value => !Number.isFinite(value) || value < 0 || value > 1))) throw new EngineError("INVALID_MASK");
    if (count * 64 > options.workingBudgetBytes) throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
    return this.staged(options, (allocate, texture) => {
      const source = texture(image.width, image.height, image.rgba);
      const mask = texture(image.width, image.height, options.mask ?? new Float32Array(image.width * image.height).fill(1), true);
      const base = allocate(image.width, image.height);
      this.pass("linearize", base, { source });
      let bright = allocate(image.width, image.height);
      this.pass("threshold", bright, { source: base.texture, mask }, { threshold: parameters.threshold, softKnee: parameters.softKnee });
      for (let step = 1; step < scale; step *= 2) {
        const next = allocate(Math.ceil(bright.width / 2), Math.ceil(bright.height / 2));
        this.pass("downsample", next, { source: bright.texture });
        bright = next;
      }
      return this.readFloat(bright);
    });
  }

  /** 在全圖低解析度亮部網格上完成原有逐級降採樣與雙向模糊，保留各尺度以避免重複插值。 */
  blurBright(image: FloatImage, options: RenderOptions): readonly FloatImage[] {
    const count = checkedPixelCount(image.width, image.height);
    if (image.rgba.length !== count * 4) throw new EngineError("INVALID_IMAGE");
    if (count * 80 > options.workingBudgetBytes) throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
    const advanced = options.parameters.advanced ?? defaultAdvanced();
    const geometry = bloomGeometry(options.parameters.radiusPx, options.pixelScale ?? 1, advanced);
    if (geometry.scale !== 1) throw new EngineError("INVALID_EFFECT_PARAMETERS");
    return this.staged(options, (allocate, texture) => {
      const levels = [texture(image.width, image.height, image.rgba)];
      const sizes = [{ width: image.width, height: image.height }];
      for (let i = 1; i < (advanced.hazeAmount > 0 ? 4 : 3); i++) {
        const previous = sizes[i - 1]!;
        const next = allocate(Math.ceil(previous.width / 2), Math.ceil(previous.height / 2));
        this.pass("downsample", next, { source: levels[i - 1]! });
        levels.push(next.texture); sizes.push(next);
      }
      const angle = advanced.rotationDeg * Math.PI / 180, streak = advanced.mode === "streak";
      return levels.map((source, i) => {
        const size = sizes[i]!;
        const horizontal = allocate(size.width, size.height), vertical = allocate(size.width, size.height);
        this.pass("blur", horizontal, { source }, { direction: streak ? [Math.cos(angle), Math.sin(angle)] : [1, 0], radius: geometry.radius, dispersion: advanced.dispersionAmount });
        this.pass("blur", vertical, { source: horizontal.texture }, { direction: streak ? [-Math.sin(angle), Math.cos(angle)] : [0, 1], radius: streak ? geometry.narrow : geometry.radius, dispersion: advanced.dispersionAmount });
        return this.readFloat(vertical);
      });
    });
  }

  /** 從全圖低解析度光暈場直接取樣有效中心，沿用原圖像素中心與原有 GLSL 合成。 */
  samplePrepared(levels: readonly FloatImage[], scale: number, rect: import("./tiles/tile-planner").PixelRect, options: RenderOptions): Float32Array<ArrayBuffer> {
    const parameters = options.parameters, advanced = parameters.advanced ?? defaultAdvanced();
    if (levels.length < 3 || levels.length > 4 || levels.some(level => level.rgba.length !== checkedPixelCount(level.width, level.height) * 4)) throw new EngineError("INVALID_IMAGE");
    if (levels.reduce((sum, level) => sum + level.rgba.byteLength, 0) + checkedPixelCount(rect.width, rect.height) * 96 > options.workingBudgetBytes) throw new EngineError("RESOURCE_BUDGET_EXCEEDED");
    return this.staged(options, (allocate, texture) => {
      const inputs = levels.map(level => texture(level.width, level.height, level.rgba));
      const output = allocate(rect.width, rect.height);
      this.pass("composite", output, { source: inputs[0]!, original: inputs[0]!, bloom0: inputs[0]!, bloom1: inputs[1]!, bloom2: inputs[2]!, haze: inputs[3] ?? inputs[2]! }, {
        intensity: parameters.intensity, exposureEv: parameters.exposureEv, tint: parameters.colorize.rgb, colorAmount: parameters.colorize.amount,
        preserveAlpha: true, background: [0, 0, 0], radius: 1, glowOnly: true, bloomScale: scale, hazeAmount: advanced.hazeAmount, outputOrigin: [rect.x, rect.y],
      });
      return this.readFloat(output).rgba;
    });
  }

  /** 有限重疊區的單層線性光，供跨層低記憶體合成使用。 */
  renderGlow(image: PixelImage, options: RenderOptions): Float32Array<ArrayBuffer> {
    return this.draw(image, options, true) as Float32Array<ArrayBuffer>;
  }

  /** 有效中心的線性光效僅與原圖合成一次。 */
  finishGlow(image: PixelImage, light: Float32Array<ArrayBuffer>, options: RenderOptions): Uint8ClampedArray<ArrayBuffer> {
    if (light.length !== checkedPixelCount(image.width, image.height) * 4) throw new EngineError("INVALID_IMAGE");
    return this.draw(image, { ...options, layers: undefined, mask: undefined, outputRect: undefined }, false, light) as Uint8ClampedArray<ArrayBuffer>;
  }

  private readFloat(target: Target): FloatImage {
    this.check();
    const gl = this.gl, rgba = new Float32Array(target.width * target.height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
    gl.readPixels(0, 0, target.width, target.height, gl.RGBA, gl.FLOAT, rgba);
    if (gl.getError() !== gl.NO_ERROR) throw new EngineError("RENDER_FAILED");
    return { width: target.width, height: target.height, rgba };
  }

  /** 隔離分階段 GPU 工作與所有暫存資源；呼叫端先以工作預算檢查完整常駐與暫存量。 */
  private staged<T>(options: RenderOptions, operation: (allocate: (width: number, height: number) => Target, texture: (width: number, height: number, data: ArrayBufferView<ArrayBuffer>, mask?: boolean) => WebGLTexture) => T): T {
    this.check(options.signal);
    const gl = this.gl, textures: WebGLTexture[] = [], framebuffers: WebGLFramebuffer[] = [];
    try {
      gl.bindVertexArray(this.vertexArray); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.disable(gl.SCISSOR_TEST); gl.disable(gl.DITHER);
      gl.colorMask(true, true, true, true); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      const allocate = (width: number, height: number): Target => {
        const texture = this.texture(width, height, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null, textures);
        const framebuffer = gl.createFramebuffer();
        if (!framebuffer) throw new EngineError("GPU_ALLOCATION_FAILED");
        framebuffers.push(framebuffer); gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new EngineError("GPU_ALLOCATION_FAILED");
        return { texture, framebuffer, width, height };
      };
      const texture = (width: number, height: number, data: ArrayBufferView<ArrayBuffer>, mask = false): WebGLTexture => this.texture(width, height, mask ? gl.R32F : data instanceof Float32Array ? gl.RGBA16F : gl.RGBA8, mask ? gl.RED : gl.RGBA, mask || data instanceof Float32Array ? gl.FLOAT : gl.UNSIGNED_BYTE, data, textures);
      const result = operation(allocate, texture);
      this.check(options.signal);
      return result;
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.bindVertexArray(null); gl.useProgram(null);
      for (const framebuffer of framebuffers) gl.deleteFramebuffer(framebuffer);
      for (const texture of textures) gl.deleteTexture(texture);
    }
  }

  private outputRegion(image: PixelImage, options: RenderOptions) {
    const rect = options.outputRect ?? { x: 0, y: 0, width: image.width, height: image.height };
    if (![rect.x, rect.y, rect.width, rect.height].every(Number.isSafeInteger) || rect.x < 0 || rect.y < 0 || rect.width < 1 || rect.height < 1 || rect.x + rect.width > image.width || rect.y + rect.height > image.height) throw new EngineError("INVALID_IMAGE");
    return rect;
  }

  /** 可重複呼叫；context lost 後也必須清理，恢復時由呼叫端建立新引擎。 */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.gl.canvas.removeEventListener("webglcontextlost", this.onLost);
    for (const program of this.programs.values())
      this.gl.deleteProgram(program);
    this.programs.clear();
    this.gl.deleteVertexArray(this.vertexArray);
  }

  private check(signal?: AbortSignal): void {
    if (this.disposed) throw new EngineError("ENGINE_DISPOSED");
    if (this.contextLost || this.gl.isContextLost())
      throw new EngineError("GPU_CONTEXT_LOST");
    if (signal?.aborted) throw new EngineError("CANCELLED");
  }

  private texture(
    width: number,
    height: number,
    internal: number,
    format: number,
    type: number,
    data: ArrayBufferView<ArrayBuffer> | null,
    textures: WebGLTexture[],
  ): WebGLTexture {
    const gl = this.gl;
    const texture = gl.createTexture();
    if (!texture) throw new EngineError("GPU_ALLOCATION_FAILED");
    textures.push(texture);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      internal,
      width,
      height,
      0,
      format,
      type,
      data,
    );
    if (gl.getError() !== gl.NO_ERROR)
      throw new EngineError("GPU_ALLOCATION_FAILED");
    return texture;
  }

  private pass(
    name: string,
    output: Target,
    textures: Record<string, WebGLTexture>,
    uniforms: Record<string, Uniform> = {},
  ): void {
    const gl = this.gl;
    const program = this.programs.get(name)!;
    gl.useProgram(program);
    gl.bindFramebuffer(gl.FRAMEBUFFER, output.framebuffer);
    gl.viewport(0, 0, output.width, output.height);
    Object.entries(textures).forEach(([key, texture], index) => {
      gl.activeTexture(gl.TEXTURE0 + index);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(gl.getUniformLocation(program, key), index);
    });
    for (const [key, value] of Object.entries(uniforms)) {
      const location = gl.getUniformLocation(program, key);
      if (typeof value === "boolean") gl.uniform1i(location, value ? 1 : 0);
      else if (typeof value === "number") {
        if (key === "radius") gl.uniform1i(location, value);
        else gl.uniform1f(location, value);
      } else if (value.length === 2) gl.uniform2f(location, value[0], value[1]);
      else gl.uniform3f(location, value[0], value[1], value[2]);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (gl.isContextLost()) throw new EngineError("GPU_CONTEXT_LOST");
    if (gl.getError() !== gl.NO_ERROR) throw new EngineError("RENDER_FAILED");
  }
}
