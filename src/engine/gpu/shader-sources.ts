/** GLSL ES 3.00 隨 TypeScript 打包，不依賴開發時檔案路徑或遠端載入。 */
export const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const HEADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
out vec4 result;
vec3 linearize(vec3 c) {
  return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, lessThanEqual(c, vec3(0.04045)));
}
vec3 encode(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, c * 12.92, lessThanEqual(c, vec3(0.0031308)));
}
vec4 sampleClamped(sampler2D image, ivec2 p) {
  return texelFetch(image, clamp(p, ivec2(0), textureSize(image, 0) - 1), 0);
}
vec4 bilinear(sampler2D image, vec2 p) {
  ivec2 base = ivec2(floor(p));
  vec2 f = fract(p);
  return mix(mix(sampleClamped(image, base), sampleClamped(image, base + ivec2(1, 0)), f.x),
    mix(sampleClamped(image, base + ivec2(0, 1)), sampleClamped(image, base + ivec2(1)), f.x), f.y);
}
`;

export const LINEARIZE =
  HEADER +
  `
uniform sampler2D source;
void main() {
  vec4 c = texelFetch(source, ivec2(gl_FragCoord.xy), 0);
  result = vec4(linearize(c.rgb) * c.a, c.a);
}`;

export const THRESHOLD =
  HEADER +
  `
uniform sampler2D source;
uniform sampler2D mask;
uniform float threshold;
uniform float softKnee;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 c = texelFetch(source, p, 0);
  float lum = c.a > 0.0 ? dot(c.rgb / c.a, vec3(0.2126, 0.7152, 0.0722)) : 0.0;
  float knee = threshold * softKnee;
  float soft = clamp(lum - threshold + knee, 0.0, 2.0 * knee);
  float contribution = max(lum - threshold, knee > 0.0 ? soft * soft / (4.0 * knee) : 0.0);
  float weight = lum > 0.0 ? contribution / lum : 0.0;
  result = vec4(c.rgb * weight * texelFetch(mask, p, 0).r, 0.0);
}`;

export const DOWNSAMPLE =
  HEADER +
  `
uniform sampler2D source;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) * 2;
  result = (sampleClamped(source, p) + sampleClamped(source, p + ivec2(1, 0)) +
    sampleClamped(source, p + ivec2(0, 1)) + sampleClamped(source, p + ivec2(1))) * 0.25;
}`;

export const BLUR =
  HEADER +
  `
uniform sampler2D source;
uniform vec2 direction;
uniform int radius;
uniform float dispersion;
void main() {
  vec2 p = vec2(gl_FragCoord.xy) - 0.5;
  vec3 channelRadius = vec3(float(radius)) * vec3(1.0 + 0.35 * dispersion, 1.0, 1.0 - 0.35 * dispersion);
  vec3 radii = ceil(channelRadius);
  vec3 sigma = max(channelRadius / 3.0, vec3(0.5));
  vec3 sum = vec3(0.0), weights = vec3(0.0);
  for (int i = -32; i <= 32; i++) {
    vec3 w = exp(-0.5 * vec3(float(i * i)) / (sigma * sigma));
    w *= step(vec3(float(abs(i))), radii);
    sum += bilinear(source, p + float(i) * direction).rgb * w;
    weights += w;
  }
  result = vec4(sum / weights, 0.0);
}`;

export const COMPOSITE =
  HEADER +
  `
uniform sampler2D source;
uniform sampler2D original;
uniform sampler2D bloom0;
uniform sampler2D bloom1;
uniform sampler2D bloom2;
uniform sampler2D haze;
uniform vec2 outputOrigin;
uniform float bloomScale;
uniform float hazeAmount;
uniform bool glowOnly;
uniform float intensity;
uniform float exposureEv;
uniform vec3 tint;
uniform float colorAmount;
uniform int radius;
uniform bool preserveAlpha;
uniform vec3 background;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) + ivec2(outputOrigin);
  vec2 center = vec2(p) + 0.5;
  vec4 base = texelFetch(source, p, 0);
  vec3 glow = bilinear(bloom0, center / bloomScale - 0.5).rgb * 0.5 + bilinear(bloom1, center / (2.0 * bloomScale) - 0.5).rgb * 0.3 +
    bilinear(bloom2, center / (4.0 * bloomScale) - 0.5).rgb * 0.2;
  glow += bilinear(haze, center / (8.0 * bloomScale) - 0.5).rgb * hazeAmount * 0.8;
  if (radius == 0) glow = texelFetch(bloom0, p, 0).rgb;
  float luminance = dot(glow, vec3(0.2126, 0.7152, 0.0722));
  glow = mix(glow, linearize(tint) * luminance, colorAmount) * intensity * exp2(exposureEv);
  if (glowOnly) { result = vec4(glow, 0.0); return; }
  // 保留 alpha 時限制透明範圍；合成背景時允許光暈擴散到背景，不重建獨立光暈 alpha。
  vec3 combined = base.rgb + glow * (preserveAlpha ? base.a : 1.0);
  if (preserveAlpha) {
    if (base.a <= 0.0) { result = vec4(0.0); return; }
    if (intensity == 0.0) { result = texelFetch(original, p, 0); return; }
    result = vec4(encode(combined / base.a), texelFetch(original, p, 0).a);
  } else {
    // 必須在線性空間先合成背景，再裁切並轉回 sRGB。
    result = vec4(encode(combined + linearize(background) * (1.0 - base.a)), 1.0);
  }
}`;

/** 線性光效先全部相加，再與同一份原圖合成；不在圖層間裁切高光。 */
export const FINISH_LAYERS = HEADER + `
uniform sampler2D source;
uniform sampler2D original;
uniform sampler2D glow;
uniform bool preserveAlpha;
uniform vec3 background;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 base = texelFetch(source, p, 0);
  vec3 light = texelFetch(glow, p, 0).rgb;
  if (preserveAlpha) {
    if (base.a <= 0.0) { result = vec4(0.0); return; }
    if (all(equal(light, vec3(0.0)))) { result = texelFetch(original, p, 0); return; }
    result = vec4(encode((base.rgb + light * base.a) / base.a), texelFetch(original, p, 0).a);
  } else {
    result = vec4(encode(base.rgb + light + linearize(background) * (1.0 - base.a)), 1.0);
  }
}`;
