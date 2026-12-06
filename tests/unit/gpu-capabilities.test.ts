import { describe, expect, it, vi } from "vitest";
import { inspectGpu } from "../../src/engine/gpu/capabilities";

/** 只驗證能力檢查的錯誤分支與資源清理，不作為真實 GPU 驗收。 */
function mockGpu(
  options: {
    float?: boolean;
    complete?: boolean;
    readback?: boolean;
    lost?: boolean;
  } = {},
) {
  const texture = {};
  const framebuffer = {};
  const mock = {
    TEXTURE_2D: 1,
    TEXTURE_BINDING_2D: 2,
    DRAW_FRAMEBUFFER_BINDING: 3,
    READ_FRAMEBUFFER_BINDING: 4,
    COLOR_CLEAR_VALUE: 5,
    COLOR_WRITEMASK: 6,
    SCISSOR_TEST: 7,
    FRAMEBUFFER: 8,
    TEXTURE_MIN_FILTER: 9,
    TEXTURE_MAG_FILTER: 10,
    NEAREST: 11,
    RGBA16F: 12,
    RGBA: 13,
    HALF_FLOAT: 14,
    COLOR_ATTACHMENT0: 15,
    FRAMEBUFFER_COMPLETE: 16,
    COLOR_BUFFER_BIT: 17,
    FLOAT: 18,
    NO_ERROR: 0,
    MAX_TEXTURE_SIZE: 19,
    MAX_RENDERBUFFER_SIZE: 20,
    DRAW_FRAMEBUFFER: 21,
    READ_FRAMEBUFFER: 22,
    MAX_VIEWPORT_DIMS: 23,
    getParameter: vi.fn((key: number) => {
      if (key === 5) return new Float32Array([0, 0, 0, 0]);
      if (key === 6) return [true, true, true, true];
      if (key === 19 || key === 20) return 16384;
      if (key === 23) return new Int32Array([16384, 16384]);
      return null;
    }),
    isEnabled: vi.fn(() => false),
    isContextLost: vi.fn(() => options.lost ?? false),
    getExtension: vi.fn(() => (options.float === false ? null : {})),
    createTexture: vi.fn(() => texture),
    createFramebuffer: vi.fn(() => framebuffer),
    bindTexture: vi.fn(),
    texParameteri: vi.fn(),
    texImage2D: vi.fn(),
    bindFramebuffer: vi.fn(),
    framebufferTexture2D: vi.fn(),
    checkFramebufferStatus: vi.fn(() => (options.complete === false ? 0 : 16)),
    disable: vi.fn(),
    enable: vi.fn(),
    colorMask: vi.fn(),
    clearColor: vi.fn(),
    clear: vi.fn(),
    readPixels: vi.fn(
      (
        _x: number,
        _y: number,
        _w: number,
        _h: number,
        _format: number,
        _type: number,
        data: Float32Array,
      ) => {
        data.set(
          options.readback === false ? [0, 0, 0, 0] : [0.25, 0.5, 0.75, 1],
        );
      },
    ),
    getError: vi.fn(() => 0),
    deleteTexture: vi.fn(),
    deleteFramebuffer: vi.fn(),
  };
  return {
    mock,
    gl: mock as unknown as WebGL2RenderingContext,
    texture,
    framebuffer,
  };
}

describe("GPU 診斷生命週期（模擬 context）", () => {
  it("浮點讀回驗證通過後釋放測試資源", () => {
    const { mock, gl, texture, framebuffer } = mockGpu();
    expect(inspectGpu(gl)).toEqual({
      ok: true,
      value: {
        maxTextureSize: 16384,
        maxRenderbufferSize: 16384,
        maxViewportWidth: 16384,
        maxViewportHeight: 16384,
      },
    });
    expect(mock.deleteTexture).toHaveBeenCalledExactlyOnceWith(texture);
    expect(mock.deleteFramebuffer).toHaveBeenCalledExactlyOnceWith(framebuffer);
  });
  it("缺少擴充與 context lost 時不分配資源", () => {
    for (const options of [{ float: false }, { lost: true }]) {
      const { mock, gl } = mockGpu(options);
      expect(inspectGpu(gl).ok).toBe(false);
      expect(mock.createTexture).not.toHaveBeenCalled();
    }
  });
  it("framebuffer 不完整或讀回數值錯誤仍釋放資源", () => {
    for (const options of [{ complete: false }, { readback: false }]) {
      const { mock, gl } = mockGpu(options);
      expect(inspectGpu(gl)).toMatchObject({
        ok: false,
        error: { code: "FLOAT_FRAMEBUFFER_INVALID" },
      });
      expect(mock.deleteTexture).toHaveBeenCalledOnce();
      expect(mock.deleteFramebuffer).toHaveBeenCalledOnce();
    }
  });
  it("配置途中發生例外仍回傳明確錯誤並清理", () => {
    const { mock, gl } = mockGpu();
    mock.texImage2D.mockImplementation(() => {
      throw new Error("allocation failed");
    });
    expect(inspectGpu(gl)).toMatchObject({
      ok: false,
      error: { code: "GPU_PROBE_FAILED" },
    });
    expect(mock.deleteTexture).toHaveBeenCalledOnce();
    expect(mock.deleteFramebuffer).toHaveBeenCalledOnce();
  });
});
