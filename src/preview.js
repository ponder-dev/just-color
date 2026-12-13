'use strict';

/*
 * The live preview, on the graphics card.
 *
 * The same LUT, then grade, then look that the export runs, drawn per frame so
 * that what somebody sees while turning a slider is what the finished file
 * will be. There is no way to preview a grade by running ffmpeg: a single
 * frame through a filter chain is tens of milliseconds and a slider needs an
 * answer in one or two, so this is the one place in the family of tools where
 * a transform is deliberately written twice.
 *
 * What keeps the two honest is that neither of them decides anything. plan.js
 * turns the sliders into gains, lifts, gammas and a curve; engine.cjs prints
 * those numbers into ffmpeg arguments; this file loads the same numbers into
 * uniforms. gradeUniforms and lookUniforms below are pure, take the plan
 * description and return plain objects, and a test runs a set of fixed grades
 * through both this file and the engine and asserts they came out with the
 * same numbers.
 *
 * Where the two genuinely cannot match, it is written down rather than hoped
 * about. See KNOWN_DIVERGENCES at the bottom of this comment block:
 *
 *   1. ffmpeg's eq works on the luma plane in YUV, so exposure, brightness and
 *      contrast leave the chroma alone. This shader works in RGB and moves all
 *      three channels, which pulls saturation about slightly at the extremes.
 *      Doing the shader in YUV would close it and is a bigger change than an
 *      extraction should make.
 *   2. eq's saturation scales the chroma planes. Here it is a mix towards a
 *      luma grey, which is the RGB analogue and not the same function.
 *   3. The VHS look's soft focus is a gaussian blur in the export, and nothing
 *      at all here, so the preview reads very slightly sharper.
 *   4. Noise is noise. The export and the preview will never have the same
 *      grain in the same place, only the same amount of it.
 *   5. The curve is a natural cubic spline on both sides, solved in plan.js
 *      here and solved again inside ffmpeg there, from the same four control
 *      points. They agree by construction. Nothing in node can render a frame,
 *      so that is asserted by reading ffmpeg's method rather than by test.
 *
 * Browser side, so nothing is pulled in from outside: plan.js is loaded by the
 * script tag before this one and found on the window at call time.
 */

/*
 * Reaching plan.js.
 *
 * Looked up when it is needed rather than when this file loads, because two
 * script tags run in the order the page lists them and a window that lists
 * them the other way round would otherwise get an undefined that never
 * recovers. In node the same lookup finds it on the sandbox global, which is
 * how the tests drive this file without a browser.
 */
function planModule() {
  if (typeof window !== 'undefined' && window.JustColorPlan) return window.JustColorPlan;
  if (typeof globalThis !== 'undefined' && globalThis.JustColorPlan) return globalThis.JustColorPlan;
  throw new Error('plan.js has to be loaded before preview.js');
}

// ---------- the shaders ----------

const PREVIEW_VERT = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = vec2((aPos.x + 1.0) * 0.5, 1.0 - (aPos.y + 1.0) * 0.5);
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

/*
 * The fragment shader.
 *
 * Every uniform in here is a coefficient out of plan.js, not a slider
 * position. That is the difference between this and the version it grew out
 * of: there the shader was handed the seven sliders and worked out its own
 * gains from them, in its own arithmetic, which meant the response curve of
 * every control existed twice and had to be kept in step by hand.
 */
const PREVIEW_FRAG = `#version 300 es
precision highp float;
precision highp sampler3D;

uniform sampler2D uVideo;
uniform sampler3D uLut;
uniform bool  uHasLut;
uniform float uLutSize;

uniform vec2  uLevels;        // black point, white point. hi <= lo means off
uniform bool  uHasCurve;
uniform vec2  uCurveX;        // the two interior knots
uniform vec4  uCurveSeg[3];   // a, b, c, d for each spline segment
uniform vec3  uMix;           // per channel gain, white balance
uniform float uGamma, uBrightness, uContrast, uSaturation;

uniform int   uLook;          // 0 none, 1 vhs, 2 grain
uniform float uChromaShift;   // pixels, red against blue
uniform float uNoise;         // peak to peak swing
uniform vec2  uScanline;      // period in rows, depth
uniform float uLookContrast, uLookSaturation;
uniform bool  uVignette;

uniform float uTime;
uniform vec2  uRes;
uniform vec2  uUvScale;       // maps canvas space to source space (aspect fit)
uniform vec2  uUvOffset;

in vec2 vUv;
out vec4 fragColor;

// Rec.601 luma, which is what ffmpeg's eq measures saturation against.
const vec3 LUMA = vec3(0.299, 0.587, 0.114);

vec2 srcUv(vec2 uv) { return uv * uUvScale + uUvOffset; }
bool outside(vec2 uv) {
  return uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0;
}

// The natural cubic spline plan.js solved, evaluated. The knots are fixed at
// 0, uCurveX.x, uCurveX.y and 1, so which segment a value falls in is two
// comparisons rather than a search.
float curveChannel(float x) {
  vec4 s;
  float t;
  if (x < uCurveX.x)      { s = uCurveSeg[0]; t = x; }
  else if (x < uCurveX.y) { s = uCurveSeg[1]; t = x - uCurveX.x; }
  else                    { s = uCurveSeg[2]; t = x - uCurveX.y; }
  return clamp(s.x + s.y * t + s.z * t * t + s.w * t * t * t, 0.0, 1.0);
}

vec3 applyLut(vec3 c) {
  if (!uHasLut) return c;
  // Half a texel in at each end, so the corners of the cube map exactly onto
  // the corners of the color space rather than half a step inside them.
  float scale = (uLutSize - 1.0) / uLutSize;
  float offset = 1.0 / (2.0 * uLutSize);
  vec3 uvw = clamp(c, 0.0, 1.0) * scale + offset;
  return texture(uLut, uvw).rgb;
}

vec3 grade(vec3 c) {
  // The conversion LUT first, always. It expects to be shown the footage as
  // recorded, and the export applies it in the same place.
  c = applyLut(c);

  // 1. black and white points
  if (uLevels.y > uLevels.x) {
    c = clamp((c - uLevels.x) / (uLevels.y - uLevels.x), 0.0, 1.0);
  }

  // 2. shadows and highlights
  if (uHasCurve) {
    c = vec3(curveChannel(c.r), curveChannel(c.g), curveChannel(c.b));
  }

  // 3. white balance
  c *= uMix;

  /*
   * 4. exposure, contrast and saturation, in the order ffmpeg's eq applies
   * them: contrast and brightness against mid grey first, then gamma, then
   * saturation. The version this came from did gamma first and contrast
   * afterwards, which is a visibly different picture at the ends of the
   * sliders and matched nothing.
   */
  c = uContrast * (c - 0.5) + 0.5 + uBrightness;
  c = pow(max(c, vec3(0.0)), vec3(1.0 / uGamma));
  c = mix(vec3(dot(c, LUMA)), c, uSaturation);

  return clamp(c, 0.0, 1.0);
}

float hash(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

void main() {
  vec2 uv = srcUv(vUv);
  if (outside(uv)) { fragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }

  vec3 col;
  if (uLook == 1) {
    // Chroma bleed: red and blue sampled a few pixels either side of green.
    float dx = uChromaShift / uRes.x;
    col.r = grade(texture(uVideo, clamp(uv + vec2(dx, 0.0), 0.0, 1.0)).rgb).r;
    col.g = grade(texture(uVideo, uv).rgb).g;
    col.b = grade(texture(uVideo, clamp(uv - vec2(dx, 0.0), 0.0, 1.0)).rgb).b;
  } else {
    col = grade(texture(uVideo, uv).rgb);
  }

  if (uLook != 0) {
    // Grain, moving. The same swing the export asks ffmpeg's noise filter for,
    // though never the same grain in the same place.
    col += (hash(vUv * uRes + vec2(uTime * 60.0, uTime * 37.0)) - 0.5) * uNoise;

    /*
     * Scanlines, as the same expression the export hands to geq:
     * a multiplier of 1 - depth * mod(row, period). The version this came from
     * darkened one row in three by a fixed amount instead, which is a
     * different pattern from the one being exported.
     */
    if (uScanline.x > 0.0 && uScanline.y > 0.0) {
      col *= 1.0 - uScanline.y * mod(floor(vUv.y * uRes.y), uScanline.x);
    }

    col = uLookContrast * (col - 0.5) + 0.5;
    col = mix(vec3(dot(col, LUMA)), col, uLookSaturation);

    // The export darkens the corners with ffmpeg's vignette, which is a lens
    // falloff model rather than this. Close enough to judge framing by, not
    // the same function.
    if (uVignette) {
      vec2 d = vUv - 0.5;
      col *= smoothstep(0.85, 0.28, dot(d, d) * 1.9);
    }
  }

  fragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

// ---------- turning the plan description into uniforms ----------

/*
 * A grade description in, shader uniforms out. Pure.
 *
 * Nothing is worked out here beyond flattening. Every value is either a number
 * that came out of plan.js untouched, or the identity for a stage that has
 * nothing to do. Keeping it to that is what makes the agreement test worth
 * anything: if this function did any arithmetic of its own, the test would be
 * comparing two derivations again instead of one.
 *
 * The identities matter. A stage plan.js left null is a stage the export
 * leaves out of the filter chain entirely, so the preview has to be given the
 * value that does nothing rather than a zero, which for a gain or a gamma
 * would black the picture out.
 */
function gradeUniforms(coefficients) {
  const c = coefficients || {};
  const eq = c.eq || {};
  const curve = c.curve || null;

  return {
    uLevels: c.levels ? [c.levels.lo, c.levels.hi] : [0, 0],
    uHasCurve: !!curve,
    // Two interior knots, and three segments of four coefficients. The flat
    // shape is what WebGL wants for a vec4 array, and the identity is a
    // straight line through the middle so a shader asked to evaluate it
    // anyway returns what it was given.
    uCurveX: curve ? [curve.xs[1], curve.xs[2]] : [0.25, 0.75],
    uCurveSeg: curve
      ? curve.segments.map((s) => [s.a, s.b, s.c, s.d])
      : [[0, 1, 0, 0], [0.25, 1, 0, 0], [0.75, 1, 0, 0]],
    uMix: c.mix ? [c.mix.rr, c.mix.gg, c.mix.bb] : [1, 1, 1],
    uGamma: eq.gamma == null ? 1 : eq.gamma,
    uBrightness: eq.brightness == null ? 0 : eq.brightness,
    uContrast: eq.contrast == null ? 1 : eq.contrast,
    uSaturation: eq.saturation == null ? 1 : eq.saturation,
  };
}

/*
 * A look description in, shader uniforms out. Pure.
 *
 * Same rule. The numbers are the ones the export asks ffmpeg for, out of the
 * one table in plan.js, rather than a second set written to look about right
 * beside them.
 */
const LOOK_INDEX = { none: 0, vhs: 1, grain: 2 };

function lookUniforms(look) {
  if (!look) {
    return {
      uLook: 0,
      uChromaShift: 0,
      uNoise: 0,
      uScanline: [0, 0],
      uLookContrast: 1,
      uLookSaturation: 1,
      uVignette: false,
    };
  }
  return {
    uLook: LOOK_INDEX[look.name] || 0,
    uChromaShift: look.chromaShiftPx,
    uNoise: look.noiseAmplitude,
    uScanline: [look.scanlinePeriod, look.scanlineDepth],
    uLookContrast: look.contrast,
    uLookSaturation: look.saturation,
    uVignette: look.vignette,
  };
}

/**
 * Everything a job needs on the card, from the job itself.
 *
 * The same entry point the engine has, so a window can hand the identical job
 * object to both and be sure neither took a different route through plan.js.
 */
function jobUniforms(job, measurements) {
  const plan = planModule();
  const j = job || {};
  const coefficients = j.grade === 'auto'
    ? plan.autoCorrection((measurements || {}).stats)
    : plan.gradeCoefficients(j.grade);
  return {
    ...gradeUniforms(coefficients),
    ...lookUniforms(plan.lookCoefficients(j.look)),
  };
}

// ---------- reading a .cube ----------

/**
 * A 3D LUT out of a .cube file.
 *
 * The format is a header of key value lines and then one triple per entry,
 * red varying fastest. Comments and the keys that describe rather than define
 * are skipped, and anything whose entry count does not match the size it
 * declared is refused outright: a partly read cube produces a picture that is
 * wrong rather than an error, which is the failure worth avoiding.
 */
function parseCube(text) {
  let size = 0;
  const data = [];
  for (const raw of String(text == null ? '' : text).split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (/^LUT_3D_SIZE/i.test(line)) {
      size = parseInt(line.split(/\s+/)[1], 10);
      continue;
    }
    if (/^(TITLE|DOMAIN_MIN|DOMAIN_MAX|LUT_1D_SIZE)/i.test(line)) continue;
    const parts = line.split(/\s+/).map(Number);
    if (parts.length >= 3 && parts.every((n) => Number.isFinite(n))) {
      data.push(parts[0], parts[1], parts[2]);
    }
  }
  if (!size || data.length !== size * size * size * 3) return null;
  return { size, data: new Float32Array(data) };
}

// ---------- the renderer ----------

class PreviewRenderer {
  constructor(canvas, video) {
    this.canvas = canvas;
    this.video = video;
    // preserveDrawingBuffer keeps the frame readable after compositing, which
    // both a still export and any regression harness rely on.
    this.gl = canvas.getContext('webgl2', {
      alpha: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
    });
    this.ok = !!this.gl;
    if (!this.ok) return;
    const gl = this.gl;

    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        this.error = gl.getShaderInfoLog(s);
        return null;
      }
      return s;
    };
    const vs = compile(gl.VERTEX_SHADER, PREVIEW_VERT);
    const fs = compile(gl.FRAGMENT_SHADER, PREVIEW_FRAG);
    if (!vs || !fs) { this.ok = false; return; }

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      this.error = gl.getProgramInfoLog(prog);
      this.ok = false;
      return;
    }
    this.prog = prog;
    gl.useProgram(prog);

    // One triangle covering the viewport, rather than two making a square.
    // Every pixel is drawn once either way and this is one vertex fewer to
    // think about.
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

    this.videoTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.videoTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.uniform1i(gl.getUniformLocation(prog, 'uVideo'), 0);

    this.lutTex = gl.createTexture();
    this.hasLut = false;
    this.lutSize = 2;
    gl.uniform1i(gl.getUniformLocation(prog, 'uLut'), 1);

    this.u = {};
    [
      'uHasLut', 'uLutSize',
      'uLevels', 'uHasCurve', 'uCurveX', 'uCurveSeg',
      'uMix', 'uGamma', 'uBrightness', 'uContrast', 'uSaturation',
      'uLook', 'uChromaShift', 'uNoise', 'uScanline',
      'uLookContrast', 'uLookSaturation', 'uVignette',
      'uTime', 'uRes', 'uUvScale', 'uUvOffset',
    ].forEach((n) => {
      this.u[n] = gl.getUniformLocation(prog, n);
    });
    this.u.uCurveSeg = gl.getUniformLocation(prog, 'uCurveSeg[0]');
  }

  /**
   * Load a .cube, or clear the one loaded. The text is passed in rather than
   * read here, because this file has no way to reach a disk and is not going
   * to grow one.
   */
  setLut(cubeText) {
    if (!this.ok) return false;
    const gl = this.gl;
    if (!cubeText) {
      this.hasLut = false;
      return true;
    }
    const lut = parseCube(cubeText);
    if (!lut) { this.hasLut = false; return false; }

    /*
     * Eight bit RGBA rather than float.
     *
     * A float 3D texture needs OES_texture_float_linear before it can be
     * filtered, and without that extension the sampler does not fail, it
     * silently returns black. Eight bits per channel is what a .cube is worth
     * on screen anyway, and it works everywhere.
     */
    const n = lut.size;
    const bytes = new Uint8Array(n * n * n * 4);
    for (let i = 0; i < n * n * n; i++) {
      bytes[i * 4] = Math.max(0, Math.min(255, Math.round(lut.data[i * 3] * 255)));
      bytes[i * 4 + 1] = Math.max(0, Math.min(255, Math.round(lut.data[i * 3 + 1] * 255)));
      bytes[i * 4 + 2] = Math.max(0, Math.min(255, Math.round(lut.data[i * 3 + 2] * 255)));
      bytes[i * 4 + 3] = 255;
    }

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, n, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    this.hasLut = true;
    this.lutSize = n;
    return true;
  }

  /**
   * Draw one frame.
   *
   * `job` is the same object the engine is handed, so there is one route from
   * a slider to a picture and it goes through plan.js. `src` is whatever is on
   * screen, and `fit` reproduces the CSS object-fit of the element it sits in
   * so the picture keeps its shape rather than stretching.
   */
  draw(job, measurements, timeSec, src, fit = 'contain', pan = { x: 0.5, y: 0.5 }) {
    if (!this.ok) return;
    const gl = this.gl;
    const v = src || this.video;
    const sw = (v && (v.videoWidth || v.naturalWidth)) || 0;
    const sh = (v && (v.videoHeight || v.naturalHeight)) || 0;
    if (!sw || !sh) return;
    const w = this.canvas.width;
    const h = this.canvas.height;
    if (!w || !h) return;

    const scale = fit === 'cover'
      ? Math.max(w / sw, h / sh)
      : Math.min(w / sw, h / sh);
    const uvScale = [w / (sw * scale), h / (sh * scale)];
    const uvOffset = fit === 'cover'
      ? [(1 - uvScale[0]) * pan.x, (1 - uvScale[1]) * pan.y]
      : [(1 - uvScale[0]) / 2, (1 - uvScale[1]) / 2];

    gl.useProgram(this.prog);
    gl.viewport(0, 0, w, h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.videoTex);
    try {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, v);
    } catch (e) {
      // A video element between frames has nothing to upload yet. Skipping the
      // frame is right; the next one will be there.
      return;
    }
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, this.lutTex);

    const u = jobUniforms(job, measurements);
    gl.uniform1i(this.u.uHasLut, this.hasLut ? 1 : 0);
    gl.uniform1f(this.u.uLutSize, this.lutSize);
    gl.uniform2f(this.u.uLevels, u.uLevels[0], u.uLevels[1]);
    gl.uniform1i(this.u.uHasCurve, u.uHasCurve ? 1 : 0);
    gl.uniform2f(this.u.uCurveX, u.uCurveX[0], u.uCurveX[1]);
    gl.uniform4fv(this.u.uCurveSeg, new Float32Array([].concat(...u.uCurveSeg)));
    gl.uniform3f(this.u.uMix, u.uMix[0], u.uMix[1], u.uMix[2]);
    gl.uniform1f(this.u.uGamma, u.uGamma);
    gl.uniform1f(this.u.uBrightness, u.uBrightness);
    gl.uniform1f(this.u.uContrast, u.uContrast);
    gl.uniform1f(this.u.uSaturation, u.uSaturation);
    gl.uniform1i(this.u.uLook, u.uLook);
    gl.uniform1f(this.u.uChromaShift, u.uChromaShift);
    gl.uniform1f(this.u.uNoise, u.uNoise);
    gl.uniform2f(this.u.uScanline, u.uScanline[0], u.uScanline[1]);
    gl.uniform1f(this.u.uLookContrast, u.uLookContrast);
    gl.uniform1f(this.u.uLookSaturation, u.uLookSaturation);
    gl.uniform1i(this.u.uVignette, u.uVignette ? 1 : 0);
    gl.uniform1f(this.u.uTime, timeSec || 0);
    gl.uniform2f(this.u.uRes, w, h);
    gl.uniform2f(this.u.uUvScale, uvScale[0], uvScale[1]);
    gl.uniform2f(this.u.uUvOffset, uvOffset[0], uvOffset[1]);

    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

const previewApi = {
  PREVIEW_VERT,
  PREVIEW_FRAG,
  LOOK_INDEX,
  parseCube,
  gradeUniforms,
  lookUniforms,
  jobUniforms,
  PreviewRenderer,
};

/*
 * Guarded the same way plan.js is, and for the same reason: this file is
 * loaded by a <script> tag beside it, and two script tags share one global
 * scope. Nothing declared at the top level here shares a name with anything at
 * the top level of plan.js. Two sibling apps hit exactly that, with a variable
 * called `api` at the top of two files, and the clash is a SyntaxError that
 * stops the second file loading rather than something anybody can see in a
 * debugger. A test loads both into one scope to prove it cannot happen here.
 */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = previewApi;
} else if (typeof window !== 'undefined') {
  window.JustColorPreview = previewApi;
}
