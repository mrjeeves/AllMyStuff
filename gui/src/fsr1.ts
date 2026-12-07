// FSR1-style spatial upscaling for the video stage: a WebGL2 port of the
// two-pass AMD FidelityFX Super Resolution 1.0 pipeline — EASU
// (edge-adaptive spatial upsampling) followed by RCAS (robust
// contrast-adaptive sharpening). Ported from AMD's MIT-licensed
// FidelityFX-FSR reference (github.com/GPUOpen-Effects/FidelityFX-FSR);
// simplified where WebGL2 lacks textureGather, faithful in structure.
//
// Why: a stream decoded below the display size used to be stretched by
// the browser's bilinear filter — soft edges, smeared text. EASU rebuilds
// edges directionally and RCAS restores local contrast, for well under a
// millisecond of GPU at 4K on anything with a real GPU. The renderer
// samples the existing 2D paint canvas (one GPU-GPU upload per frame) and
// presents on an overlay canvas, so the decode pipeline doesn't change at
// all — kill the overlay and the plain path is exactly what it was.

const VS = `#version 300 es
precision highp float;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

// EASU — directional analysis on the luma of the 12-tap neighborhood,
// then an anisotropic lanczos-ish accumulation with deringing.
const EASU_FS = `#version 300 es
precision highp float;
uniform sampler2D src;
uniform vec2 srcSize;
uniform vec2 dstSize;
uniform bool textMode;
out vec4 outColor;

float lum(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

vec3 tap(vec2 p) {
  return texture(src, (p + 0.5) / srcSize).rgb;
}

// Separable, clamped Catmull–Rom keeps straight glyph strokes invariant along
// their length at fractional zoom. The directional kernel can change their
// contrast as the orthogonal sampling phase moves through the source grid.
vec3 cubic(vec3 a, vec3 b, vec3 c, vec3 d, float t) {
  vec3 color = b + 0.5 * t * ((c - a) + t * ((2.0 * a - 5.0 * b + 4.0 * c - d)
    + t * (3.0 * (b - c) + d - a)));
  return clamp(color, min(b, c), max(b, c));
}

vec3 textRow(vec2 p, float x) {
  return cubic(tap(p - vec2(1.0, 0.0)), tap(p), tap(p + vec2(1.0, 0.0)),
    tap(p + vec2(2.0, 0.0)), x);
}

// Accumulate one tap with the rotated/scaled kernel.
void acc(inout vec3 color, inout float weight, vec2 off, vec2 dir, vec2 len, vec3 c) {
  vec2 v = vec2(dot(off, dir), dot(off, vec2(-dir.y, dir.x)));
  v *= len;
  float d2 = min(dot(v, v), 4.0);
  // 25/16 * (2/5 d2 - 1)^2 - (25/16 - 1), windowed by (1/4 d2 - 1)^2 —
  // AMD's polynomial approximation of the negative-lobe kernel.
  float wB = 0.4 * d2 - 1.0;
  float wA = 0.25 * d2 - 1.0;
  float w = (25.0 / 16.0 * wB * wB - (25.0 / 16.0 - 1.0)) * (wA * wA);
  color += c * w;
  weight += w;
}

void main() {
  vec2 pp = gl_FragCoord.xy * (srcSize / dstSize) - 0.5;
  vec2 fp = floor(pp);
  vec2 f = pp - fp;
  if (textMode && any(notEqual(dstSize, srcSize * round(dstSize / srcSize)))) {
    vec3 a = textRow(fp - vec2(0.0, 1.0), f.x);
    vec3 b = textRow(fp, f.x);
    vec3 c = textRow(fp + vec2(0.0, 1.0), f.x);
    vec3 d = textRow(fp + vec2(0.0, 2.0), f.x);
    outColor = vec4(cubic(a, b, c, d, f.y), 1.0);
    return;
  }

  //  b c
  // e f g h
  // i j k l
  //  n o
  vec3 cb = tap(fp + vec2(0.0, -1.0));
  vec3 cc = tap(fp + vec2(1.0, -1.0));
  vec3 ce = tap(fp + vec2(-1.0, 0.0));
  vec3 cf = tap(fp + vec2(0.0, 0.0));
  vec3 cg = tap(fp + vec2(1.0, 0.0));
  vec3 ch = tap(fp + vec2(2.0, 0.0));
  vec3 ci = tap(fp + vec2(-1.0, 1.0));
  vec3 cj = tap(fp + vec2(0.0, 1.0));
  vec3 ck = tap(fp + vec2(1.0, 1.0));
  vec3 cl = tap(fp + vec2(2.0, 1.0));
  vec3 cn = tap(fp + vec2(0.0, 2.0));
  vec3 co = tap(fp + vec2(1.0, 2.0));

  float lb = lum(cb), lc = lum(cc), le = lum(ce), lf = lum(cf);
  float lg = lum(cg), lh = lum(ch), li = lum(ci), lj = lum(cj);
  float lk = lum(ck), ll = lum(cl), ln = lum(cn), lo = lum(co);

  // Direction from the interpolated cross-gradients of the inner quad.
  float dirX = (lg - le) * (1.0 - f.x) + (lh - lf) * f.x;
  float dirYtop = (lj - lb) * (1.0 - f.x) + (lk - lc) * f.x;
  float dirYbot = (ln - lf) * (1.0 - f.x) + (lo - lg) * f.x;
  float dirY = dirYtop * (1.0 - f.y) + dirYbot * f.y;
  vec2 dir = vec2(dirX, dirY);
  float dl = dot(dir, dir);
  if (dl < 1.0 / 32768.0) { dir = vec2(1.0, 0.0); dl = 1.0; }
  dir *= inversesqrt(dl);

  // Edge length metric -> kernel stretch (AMD: feature strength from the
  // inner quad's local contrast).
  float mn4 = min(min(lf, lg), min(lj, lk));
  float mx4 = max(max(lf, lg), max(lj, lk));
  float contrast = clamp(abs(mx4 - mn4) * 4.0, 0.0, 1.0);
  float stretch = 1.0 + contrast; // 1 (soft) .. 2 (hard edge)
  // The gradient points across the edge. Shorten the kernel in that
  // direction for application text so narrow strokes keep their contrast.
  float textStretch = 1.0 + 0.75 * contrast;
  vec2 len = textMode
    ? vec2(textStretch, 1.0 / textStretch)
    : vec2(1.0 / stretch, stretch);

  vec3 color = vec3(0.0);
  float weight = 0.0;
  acc(color, weight, vec2(0.0, -1.0) - f, dir, len, cb);
  acc(color, weight, vec2(1.0, -1.0) - f, dir, len, cc);
  acc(color, weight, vec2(-1.0, 0.0) - f, dir, len, ce);
  acc(color, weight, vec2(0.0, 0.0) - f, dir, len, cf);
  acc(color, weight, vec2(1.0, 0.0) - f, dir, len, cg);
  acc(color, weight, vec2(2.0, 0.0) - f, dir, len, ch);
  acc(color, weight, vec2(-1.0, 1.0) - f, dir, len, ci);
  acc(color, weight, vec2(0.0, 1.0) - f, dir, len, cj);
  acc(color, weight, vec2(1.0, 1.0) - f, dir, len, ck);
  acc(color, weight, vec2(2.0, 1.0) - f, dir, len, cl);
  acc(color, weight, vec2(0.0, 2.0) - f, dir, len, cn);
  acc(color, weight, vec2(1.0, 2.0) - f, dir, len, co);
  vec3 c = color / max(weight, 1e-4);

  // Deringing: clamp to the inner quad's range.
  vec3 lo4 = min(min(cf, cg), min(cj, ck));
  vec3 hi4 = max(max(cf, cg), max(cj, ck));
  outColor = vec4(clamp(c, lo4, hi4), 1.0);
}`;

// RCAS — 5-tap cross sharpening bounded by the local min/max so it can't
// ring; sharpness is AMD's attenuation-style knob folded to a constant.
const RCAS_FS = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D src;
uniform float sharpness;
uniform bool textMode;
out vec4 outColor;

vec3 tap(ivec2 p, ivec2 last) {
  return texelFetch(src, clamp(p, ivec2(0), last), 0).rgb;
}

void main() {
  // This pass is 1:1. Flooring interpolated UVs at a texel boundary can
  // pick the preceding row or column when the interpolation rounds down.
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 last = textureSize(src, 0) - 1;
  vec3 e = texelFetch(src, p, 0).rgb;
  vec3 b = tap(p + ivec2(0, -1), last);
  vec3 d = tap(p + ivec2(-1, 0), last);
  vec3 f = tap(p + ivec2(1, 0), last);
  vec3 h = tap(p + ivec2(0, 1), last);
  vec3 mn = min(min(b, d), min(f, h));
  vec3 mx = max(max(b, d), max(f, h));
  // Text-adaptive sharpness: glyph strokes live in high local-contrast
  // neighborhoods — push those toward full sharpening while smooth
  // gradients (photos, video) ease off, so text crisps up without
  // frying continuous tone.
  float range = max(mx.r - mn.r, max(mx.g - mn.g, mx.b - mn.b));
  float textiness = smoothstep(0.04, 0.30, range);
  float sh = sharpness * mix(0.55, 1.2, textiness);
  // Per-channel limiter: how far we may sharpen before exceeding the
  // local range (AMD's noise-safe lobe).
  vec3 hitLo = mn / (4.0 * mx + 1e-4);
  vec3 hitHi = (1.0 - mx) / (4.0 * mn - 4.0 + 1e-4);
  vec3 lobeRGB = max(-hitLo, hitHi);
  float lobe = max(-0.1875, min(max(lobeRGB.r, max(lobeRGB.g, lobeRGB.b)), 0.0)) * sh;
  float rcp = 1.0 / (4.0 * lobe + 1.0);
  vec3 color = ((b + d + f + h) * lobe + e) * rcp;
  if (textMode) color = clamp(color, min(mn, e), max(mx, e));
  outColor = vec4(color, 1.0);
}`;

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(s) ?? "shader compile failed");
  }
  return s;
}

function program(gl: WebGL2RenderingContext, fs: string): WebGLProgram {
  const p = gl.createProgram()!;
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, VS));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(p) ?? "program link failed");
  }
  return p;
}

/** The two-pass FSR1-style upscaler bound to one overlay canvas. */
export class Fsr1 {
  private gl: WebGL2RenderingContext;
  private easu: WebGLProgram;
  private rcas: WebGLProgram;
  private srcTex: WebGLTexture;
  private midTex: WebGLTexture;
  private fbo: WebGLFramebuffer;
  private midSize = [0, 0];

  constructor(private canvas: HTMLCanvasElement, private textMode = false) {
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
    });
    if (!gl) throw new Error("WebGL2 unavailable");
    this.gl = gl;
    this.easu = program(gl, EASU_FS);
    this.rcas = program(gl, RCAS_FS);
    this.srcTex = gl.createTexture()!;
    this.midTex = gl.createTexture()!;
    this.fbo = gl.createFramebuffer()!;
    for (const t of [this.srcTex, this.midTex]) {
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    }
  }

  /** Upscale `source` (the painted 2D canvas) to `dw`×`dh` device pixels. */
  render(source: TexImageSource, sw: number, sh: number, dw: number, dh: number) {
    const gl = this.gl;
    if (gl.isContextLost()) throw new Error("WebGL2 context lost");
    if (this.canvas.width !== dw) this.canvas.width = dw;
    if (this.canvas.height !== dh) this.canvas.height = dh;

    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);

    if (this.midSize[0] !== dw || this.midSize[1] !== dh) {
      gl.bindTexture(gl.TEXTURE_2D, this.midTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, dw, dh, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      this.midSize = [dw, dh];
    }

    // Pass 1: EASU src -> mid.
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.midTex, 0);
    gl.viewport(0, 0, dw, dh);
    gl.useProgram(this.easu);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.srcTex);
    gl.uniform1i(gl.getUniformLocation(this.easu, "src"), 0);
    gl.uniform2f(gl.getUniformLocation(this.easu, "srcSize"), sw, sh);
    gl.uniform2f(gl.getUniformLocation(this.easu, "dstSize"), dw, dh);
    gl.uniform1i(gl.getUniformLocation(this.easu, "textMode"), Number(this.textMode));
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Pass 2: RCAS mid -> screen.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, dw, dh);
    gl.useProgram(this.rcas);
    gl.bindTexture(gl.TEXTURE_2D, this.midTex);
    gl.uniform1i(gl.getUniformLocation(this.rcas, "src"), 0);
    gl.uniform1f(gl.getUniformLocation(this.rcas, "sharpness"), 0.87);
    gl.uniform1i(gl.getUniformLocation(this.rcas, "textMode"), Number(this.textMode));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose() {
    const lose = this.gl.getExtension("WEBGL_lose_context");
    lose?.loseContext();
  }
}
