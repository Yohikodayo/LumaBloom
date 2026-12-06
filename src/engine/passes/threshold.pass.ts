/** 線性亮度擷取比例；softKnee 為相對門檻的 0–1 比例，與 GLSL 共用數值語意。 */
export function thresholdWeight(
  luminance: number,
  threshold: number,
  softKnee: number,
): number {
  if (luminance <= 0) return 0;
  const knee = threshold * softKnee;
  const soft = Math.min(Math.max(luminance - threshold + knee, 0), 2 * knee);
  const contribution = Math.max(
    luminance - threshold,
    knee > 0 ? (soft * soft) / (4 * knee) : 0,
  );
  return contribution / luminance;
}
