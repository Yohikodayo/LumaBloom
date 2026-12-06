import { EngineError } from "../errors";
import { VERTEX } from "./shader-sources";

/** 編譯可重用的全畫面 pass；失敗時釋放 shader／program，不將驅動日誌傳給 UI。 */
export function createProgram(
  gl: WebGL2RenderingContext,
  fragment: string,
): WebGLProgram {
  const shaders: WebGLShader[] = [];
  const program = gl.createProgram();
  if (!program) throw new EngineError("GPU_ALLOCATION_FAILED");
  try {
    for (const [type, source] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, fragment],
    ] as const) {
      const shader = gl.createShader(type);
      if (!shader) throw new EngineError("GPU_ALLOCATION_FAILED");
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
        throw new EngineError("SHADER_COMPILE_FAILED");
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS))
      throw new EngineError("SHADER_COMPILE_FAILED");
    return program;
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  } finally {
    for (const shader of shaders) gl.deleteShader(shader);
  }
}
