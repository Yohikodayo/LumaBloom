/** 實際建立 RGBA16F framebuffer 後取得的 GPU 能力，不代表效能承諾。 */
export interface GpuCapabilities {
  readonly maxTextureSize: number;
  readonly maxRenderbufferSize: number;
  readonly maxViewportWidth: number;
  readonly maxViewportHeight: number;
}

export type GpuErrorCode =
  | "WEBGL2_UNAVAILABLE"
  | "FLOAT_BUFFER_UNAVAILABLE"
  | "FLOAT_FRAMEBUFFER_INVALID"
  | "GPU_PROBE_FAILED";
export type GpuProbeResult =
  | { readonly ok: true; readonly value: GpuCapabilities }
  | {
      readonly ok: false;
      readonly error: { readonly code: GpuErrorCode; readonly message: string };
    };

/**
 * 檢查必要擴充、RGBA16F 可渲染性與浮點讀回；所有暫時資源皆於結束時釋放。
 * 不建立軟體或不同格式的畫質替代方案，貼圖上限不作原圖匯入配額。
 */
export function inspectGpu(gl: WebGL2RenderingContext): GpuProbeResult {
  let texture: WebGLTexture | null = null;
  let framebuffer: WebGLFramebuffer | null = null;
  const previousTexture: WebGLTexture | null = gl.getParameter(
    gl.TEXTURE_BINDING_2D,
  ) as WebGLTexture | null;
  const previousDraw: WebGLFramebuffer | null = gl.getParameter(
    gl.DRAW_FRAMEBUFFER_BINDING,
  ) as WebGLFramebuffer | null;
  const previousRead: WebGLFramebuffer | null = gl.getParameter(
    gl.READ_FRAMEBUFFER_BINDING,
  ) as WebGLFramebuffer | null;
  const previousClear = gl.getParameter(gl.COLOR_CLEAR_VALUE) as Float32Array;
  const previousScissor = gl.isEnabled(gl.SCISSOR_TEST);
  const previousColorMask = gl.getParameter(gl.COLOR_WRITEMASK) as boolean[];
  try {
    if (gl.isContextLost()) return failure("GPU_PROBE_FAILED");
    if (!gl.getExtension("EXT_color_buffer_float"))
      return failure("FLOAT_BUFFER_UNAVAILABLE");
    texture = gl.createTexture();
    framebuffer = gl.createFramebuffer();
    if (!texture || !framebuffer) return failure("GPU_PROBE_FAILED");
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA16F,
      1,
      1,
      0,
      gl.RGBA,
      gl.HALF_FLOAT,
      null,
    );
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.TEXTURE_2D,
      texture,
      0,
    );
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
      return failure("FLOAT_FRAMEBUFFER_INVALID");
    gl.disable(gl.SCISSOR_TEST);
    gl.colorMask(true, true, true, true);
    gl.clearColor(0.25, 0.5, 0.75, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const pixel = new Float32Array(4);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, pixel);
    if (
      gl.getError() !== gl.NO_ERROR ||
      pixel.some(
        (value, index) =>
          Math.abs(value - [0.25, 0.5, 0.75, 1][index]!) > 0.001,
      )
    ) {
      return failure("FLOAT_FRAMEBUFFER_INVALID");
    }
    const viewport = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array;
    const value = {
      maxTextureSize: Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)),
      maxRenderbufferSize: Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)),
      maxViewportWidth: viewport[0]!,
      maxViewportHeight: viewport[1]!,
    };
    if (Object.values(value).some((v) => !Number.isSafeInteger(v) || v < 1))
      return failure("GPU_PROBE_FAILED");
    return { ok: true, value };
  } catch {
    return failure("GPU_PROBE_FAILED");
  } finally {
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, previousDraw);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previousRead);
    gl.bindTexture(gl.TEXTURE_2D, previousTexture);
    gl.clearColor(
      previousClear[0]!,
      previousClear[1]!,
      previousClear[2]!,
      previousClear[3]!,
    );
    gl.colorMask(
      previousColorMask[0]!,
      previousColorMask[1]!,
      previousColorMask[2]!,
      previousColorMask[3]!,
    );
    if (previousScissor) gl.enable(gl.SCISSOR_TEST);
    if (framebuffer) gl.deleteFramebuffer(framebuffer);
    if (texture) gl.deleteTexture(texture);
  }
}

/** 建立獨立的診斷 context，檢查後立即釋放，不干擾未來預覽 context。 */
export function probeGpu(): GpuProbeResult {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", {
    antialias: false,
    depth: false,
    stencil: false,
  });
  if (!gl) return failure("WEBGL2_UNAVAILABLE");
  try {
    return inspectGpu(gl);
  } finally {
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}

function failure(code: GpuErrorCode): GpuProbeResult {
  const messages: Record<GpuErrorCode, string> = {
    WEBGL2_UNAVAILABLE: "無法建立 WebGL 2 環境，無法執行光效處理。",
    FLOAT_BUFFER_UNAVAILABLE: "GPU 缺少浮點色彩緩衝擴充，無法執行光效處理。",
    FLOAT_FRAMEBUFFER_INVALID: "GPU 無法正確渲染或讀回 RGBA16F 浮點緩衝區。",
    GPU_PROBE_FAILED: "GPU 能力檢查失敗，請重新檢查或重新啟動應用程式。",
  };
  return { ok: false, error: { code, message: messages[code] } };
}
