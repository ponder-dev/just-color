'use strict';

/*
 * Every decision Just Color makes, and nothing else.
 *
 * What a grade is asking for, what the numbers behind it work out to, and
 * which file it is safe to write to. Pure functions over plain objects: no
 * ffmpeg, no WebGL, no filesystem, no Electron, no DOM.
 *
 * That purity matters more here than anywhere else in this family of tools,
 * because color is the one feature where the same transform genuinely has to
 * exist twice. The export is an ffmpeg filter chain. The preview is a fragment
 * shader, because you cannot preview a grade by running ffmpeg once per frame.
 * Two implementations that must agree eventually do not, and when they stop
 * agreeing the preview lies about the export and nobody finds out until the
 * file is finished.
 *
 * So this file holds the maths, once, and hands both sides the same answer.
 * gradeCoefficients() turns seven slider positions into the actual gains,
 * lifts, gammas and curve that a grade consists of. engine.cjs formats those
 * numbers into ffmpeg arguments. preview.js loads the same numbers into shader
 * uniforms. Neither derives anything of its own, and a test asserts they got
 * the same numbers from the same input.
 *
 * Everything here is rounded to the precision the ffmpeg string will carry, in
 * this file rather than at the point of printing, so that the shader is fed the
 * value ffmpeg was actually given rather than a slightly longer one. That is
 * what makes the agreement test an exact comparison instead of a tolerance.
 *
 * The promise: an original is only ever read. Nothing here deletes, moves or
 * overwrites a file somebody already had. That rule is enforced in more than
 * one place on purpose, because a rule enforced in one convenient place is a
 * rule enforced nowhere in particular.
 *
 * A job:
 *
 *   {
 *     video: '/path/to/clip.mp4',   // read, never written
 *     lut: '/path/to/convert.cube', // read, never written, or null
 *     grade: { exposure: 0, ... },  // slider positions, or 'auto'
 *     look: 'none',                 // a film look laid over the top
 *     output: {
 *       dir: null,                  // where it goes, or beside the video
 *       format: 'mp4',              // the container the graded video is written in
 *       path: null,                 // once chosen, so validate can check it
 *     },
 *   }
 *
 * Measurements are what has actually been looked at, and every one of them is
 * optional, because a job is worth checking before anything has been probed:
 *
 *   { width, height, duration, fps, hasAudio, stats: { ylow, yavg, yhigh, uavg, vavg, satavg,
 *     neutral: { share, r, g, b, bands } } }
 *
 * It is deliberately loadable two ways, as a CommonJS module in node and as a
 * plain <script> in a browser window, which is why there is nothing pulled in
 * from outside anywhere in it and why the export at the bottom is guarded.
 */

/*
 * The sentences this file and the engine say to a person go through
 * planWords.t, so the window can have them in its language. Until someone
 * hands over other words they are the English, filled in exactly as a
 * template string would be, which is what the command line prints: it stays
 * English on purpose (its output is read by scripts and assistants), so it
 * never calls useWords and its output does not change by a byte. The window
 * (app.js, with Kit) and the main side (with its kit language) each call
 * useWords, so what they show or send is translated.
 */
const englishFill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m));
const english = {
  t: (source, vars) => englishFill(source, vars),   // strings: passes on
  tn: (n, one, other, vars = {}) => englishFill(n === 1 ? one : other, Object.assign({ n: String(n) }, vars)),
};
let planWords = english;

/** Hand over the words to say things in: { t, tn }, as the kit gives them. */
function useWords(w) {
  planWords = w && typeof w.t === 'function' && typeof w.tn === 'function' ? { t: w.t, tn: w.tn } : english;
  return planWords;
}

/** The words in use now, for the engine, which says things through the same hook. */
function words() {
  return planWords;
}

/*
 * The seven sliders, and what each one means.
 *
 * All of them run -100 to 100, where 0 is the footage as shot. Seven is the
 * whole set on purpose: these are the controls somebody actually turns, and
 * every one of them maps onto a filter that already exists rather than onto a
 * curve nobody can predict.
 */
const SLIDERS = ['exposure', 'contrast', 'temperature', 'tint', 'saturation', 'highlights', 'shadows'];

const SLIDER_MIN = -100;
const SLIDER_MAX = 100;

/*
 * A grade with nothing moved. Treat it as read only: it is a starting point to
 * spread into a new object, not a thing to edit in place.
 *
 * `levels` is not a slider. It is the black and white point measured off the
 * footage, set by the auto pass, and it is a pair of numbers in 0 to 1 rather
 * than a position in -100 to 100. Null means leave the range alone.
 */
const DEFAULT_GRADE = {
  exposure: 0,
  contrast: 0,
  temperature: 0,
  tint: 0,
  saturation: 0,
  highlights: 0,
  shadows: 0,
  levels: null,
};

/*
 * How far each slider is allowed to push the thing it controls.
 *
 * These are the numbers that decide what the tool feels like, so they are
 * named and gathered rather than buried in the middle of a filter string.
 * Changing one changes the export and the preview together, which is the whole
 * reason they live here.
 */
const RESPONSE = {
  // Exposure is done as a gamma rather than a straight brightness, so it lifts
  // the midtones without flattening the highlights into white.
  exposureGamma: 0.75,
  exposureBrightness: 0.08,
  contrast: 0.45,
  saturation: 0.8,
  // Temperature moves red against blue, tint moves green against both. The
  // tint figure is smaller because green is most of the luma, so the same
  // movement there is far more visible.
  temperature: 0.22,
  tint: 0.15,
  // Shadows and highlights move the two interior control points of a curve.
  shadows: 0.22,
  highlights: 0.22,
};

/*
 * The curve behind the shadows and highlights sliders.
 *
 * Four control points, the two ends pinned so black stays black and white
 * stays white, and the two in between driven by the sliders. The x positions
 * are fixed: they are where a quarter tone and a three quarter tone sit, which
 * is what those two words mean.
 */
const CURVE_X = [0, 0.25, 0.75, 1];

// A curve control point is only worth emitting once the slider has actually
// been moved. Below this it is a rounding difference, and a curve that does
// nothing still costs a filter and a pass over every pixel.
const SLIDER_EPSILON = 0.01;

/*
 * Film looks, laid over the top of the grade.
 *
 * One table, holding both the ffmpeg side and the shader side of each look, so
 * that the two cannot drift apart the way they had in the app this came out
 * of: there the VHS look was written twice, and the two copies disagreed about
 * contrast (1.1 against 1.06), about saturation (1.2 against 1.12) and about
 * what a scanline even is (ffmpeg darkened every third row progressively, the
 * shader darkened one row in three by a fixed amount). Nobody had noticed,
 * because nobody can hold a moving picture in memory well enough to notice.
 * The export is the thing being sold, so where they disagreed the ffmpeg
 * numbers are the ones kept.
 *
 * `grain` is here because it was in the original and could never be reached:
 * nothing in that app ever set the look to it. It works, so it is offered.
 */
const LOOKS = {
  none: {
    label: 'As shot',
  },
  vhs: {
    label: 'VHS tape',
    chromaShiftPx: 6,     // how far red and blue are pulled apart, in pixels
    chromaLiftPx: 2,      // and vertically, which only the export does
    blurSigma: 0.8,       // soft tape focus, which only the export does
    noise: 18,            // tape grain, on ffmpeg's 0 to 100 noise scale
    // Temporal noise that also varies across the frame, which is what tape
    // does. Plain temporal noise on its own reads as digital sensor noise.
    noiseFlags: 't+u',
    scanlinePeriod: 3,    // every third row
    scanlineDepth: 0.11,
    saturation: 1.2,
    contrast: 1.1,
    vignette: true,
    vignetteAngle: 'PI/4.5',
  },
  grain: {
    label: 'Film grain',
    noise: 8,
    // Temporal only, so the grain moves without crawling in a pattern.
    noiseFlags: 't',
    contrast: 1.03,
    vignette: false,
    // Pure noise, which h264 spends bits on at any fixed quality: see GRAIN_CAP.
    capBitrate: true,
  },
};

const DEFAULT_LOOK = 'none';

/*
 * The size of a film grain export.
 *
 * Grain is noise, and h264 at a fixed quality (crf 18) spends bits on noise
 * as it would on detail. Measured on generated 720p clips of 3 and 1.8 Mbps,
 * the grain look wrote 56 and 61 MB from 10 seconds: about 45 Mbps, 15 and 34
 * times the source. The VHS look is noisy too but its soft focus follows the
 * noise, and it wrote 1.7 and 1.6 times the source, so only looks marked
 * capBitrate are held.
 *
 * Held at multiple times the source's own bitrate, never below floorKbps (a
 * very small or very low rate source still needs room for the grain itself),
 * as a ceiling over the quality setting rather than instead of it: a quiet
 * scene still comes out smaller than the cap. Measured on the 3 Mbps clip,
 * 3 times (a 9 Mbps ceiling) gave 11 MB against 56, 6 Mbps gave 7.8 MB and
 * 12 gave 14, and the picture differed from the uncapped one by the same
 * amount at all three (PSNR 35.4, 35.6 and 35.8 dB: the difference is the
 * noise itself, which is never the same twice). So the middle one: the grain
 * stays visibly grain, and the file is a few times the source rather than
 * sixteen. The floor of 4 Mbps is what 720p grain wants at the quietest.
 */
const GRAIN_CAP = { multiple: 3, floorKbps: 4000 };
const GRAIN_SIZES = ['capped', 'full'];

/** The bitrate ceiling in kilobits a second for a source of this many bits a second. */
function grainCapKbps(sourceBitsPerSec) {
  const src = Number(sourceBitsPerSec);
  const scaled = Number.isFinite(src) && src > 0 ? (src * GRAIN_CAP.multiple) / 1000 : 0;
  return Math.max(GRAIN_CAP.floorKbps, Math.round(scaled));
}

/*
 * What the export will be held to, or null when it is not held: not a look
 * that is held, grain written at full size on request, or lossless (which has
 * no bitrate to hold). maxBytes is the ceiling times the length, an upper
 * bound (the length is counted one second long, for the encoder's buffer) that
 * sound copied across adds to; a quiet scene writes less.
 */
function sizeLimit(look, measurements, options = {}) {
  const def = LOOKS[look == null ? DEFAULT_LOOK : String(look)];
  if (!def || !def.capBitrate || options.fullGrain || options.lossless) return null;
  const m = measurements || {};
  const kbps = grainCapKbps(m.bitrate);
  const seconds = Number(m.duration) > 0 ? Number(m.duration) : 0;
  // The encoder's buffer is one second of the ceiling, and a file can run that
  // far over it before the ceiling bites, so the length is counted one second long.
  return { kbps, bufferKbps: kbps, maxBytes: seconds ? Math.round((kbps * 1000 / 8) * (seconds + 1)) : null };
}

/*
 * Turning ffmpeg's noise strength into a shader amplitude.
 *
 * ffmpeg's noise filter takes a strength on its own scale and adds noise in
 * eight bit sample units. The shader works in 0 to 1 floats. This divisor is
 * calibrated against the app this came from, where a strength of 18 was drawn
 * as a swing of 0.12 and looked right beside the export. It is a match by eye,
 * not a derivation, and it is written down here so it is one number rather
 * than two constants in two files.
 */
const NOISE_SCALE = 150;

/*
 * Containers the graded video can be written in.
 *
 * All three take h264, so the choice is about what the machine at the other
 * end will open rather than about quality.
 */
const OUTPUT_FORMATS = {
  mp4: { label: 'MP4', ext: '.mp4' },
  mov: { label: 'MOV', ext: '.mov' },
  mkv: { label: 'MKV', ext: '.mkv' },
};

const DEFAULT_FORMAT = 'mp4';

/*
 * The Save window's types, the chosen format first. A dialog offers the first
 * type as its own, so the type follows the Format the person picked and the
 * suggested name (which carries that format's extension) agrees with it.
 */
function saveFilters(format) {
  const names = Object.keys(OUTPUT_FORMATS);
  const first = names.includes(format) ? format : DEFAULT_FORMAT;
  return [first, ...names.filter((n) => n !== first)]
    .map((name) => ({ name: planWords.t('{format} video', { format: OUTPUT_FORMATS[name].label }), extensions: [name] }));
}

/*
 * A typed save name with the container's extension. Only one of the formats
 * this writes counts as an extension, in any letter case: "Dr. Smith interview"
 * has dots in it and none at the end, so everything after its last dot must not
 * be taken for one. A name that already ends in one is kept as typed, because
 * the name decides what is written; any other name has the format's added.
 * A trailing dot is dropped first.
 */
function nameWithExtension(file, format) {
  const shape = OUTPUT_FORMATS[format] || OUTPUT_FORMATS[DEFAULT_FORMAT];
  const given = String(file == null ? '' : file).replace(/\.+$/, '');
  const base = given.split(/[\\/]/).pop();
  const cut = base.lastIndexOf('.');
  const ext = cut > 0 ? base.slice(cut).toLowerCase() : '';
  const known = Object.keys(OUTPUT_FORMATS).some((f) => OUTPUT_FORMATS[f].ext === ext);
  return known ? given : given + shape.ext;
}

// The only LUT format worth reading. Anything else would parse to no cube at
// all, which is a confusing way to find out the file was the wrong kind.
const LUT_EXTENSIONS = ['.cube'];

/*
 * A job with nothing chosen yet. Read only, like DEFAULT_GRADE.
 */
const DEFAULT_JOB = {
  video: null,
  lut: null,
  grade: null,
  look: DEFAULT_LOOK,
  output: { dir: null, format: DEFAULT_FORMAT, path: null },
};

// ---------- small numeric helpers ----------

function num(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}

/*
 * Round to the number of places the ffmpeg argument will carry.
 *
 * Done here rather than at the point of printing, so that the shader and the
 * filter string hold the same value rather than two values that agree to
 * within a printf. Going through toFixed and back is deliberate: it gives a
 * number whose own toFixed at the same precision reproduces these digits
 * exactly, which is what lets the agreement test compare with equals rather
 * than with a tolerance.
 */
function round(n, places) {
  const v = num(n, 0);
  if (!Number.isFinite(v)) return 0;
  return Number(v.toFixed(places));
}

// A slider position as a fraction of full travel, clamped. Everything the
// sliders drive is expressed in terms of this one number.
function slider(value) {
  return clamp(num(value, 0), SLIDER_MIN, SLIDER_MAX) / 100;
}

// ---------- the curve ----------

/*
 * A natural cubic spline through a handful of points.
 *
 * ffmpeg's curves filter interpolates its control points with a natural cubic
 * spline, so the preview has to as well or the two disagree in the middle of
 * every segment while agreeing perfectly at the points a test would check.
 * Solving it here means the shader evaluates the same polynomial ffmpeg does
 * rather than the straight lines the original preview drew between the points.
 *
 * Returns one cubic per segment, as y = a + b*t + c*t^2 + d*t^3 where t is the
 * distance from the start of that segment. Natural means the second derivative
 * is zero at both ends, which is what stops the curve overshooting past white.
 */
function splineSegments(xs, ys) {
  const n = xs.length;
  const h = [];
  for (let i = 0; i < n - 1; i++) h.push(xs[i + 1] - xs[i]);

  // Second derivatives at the knots. The two ends are zero by definition, so
  // only the interior ones are solved for, by a plain tridiagonal sweep.
  const m = new Array(n).fill(0);
  const size = n - 2;
  if (size > 0) {
    const lower = [];
    const diag = [];
    const upper = [];
    const rhs = [];
    for (let i = 1; i < n - 1; i++) {
      lower.push(h[i - 1]);
      diag.push(2 * (h[i - 1] + h[i]));
      upper.push(h[i]);
      rhs.push(6 * ((ys[i + 1] - ys[i]) / h[i] - (ys[i] - ys[i - 1]) / h[i - 1]));
    }
    // Forward elimination, then back substitution.
    for (let i = 1; i < size; i++) {
      const factor = lower[i] / diag[i - 1];
      diag[i] -= factor * upper[i - 1];
      rhs[i] -= factor * rhs[i - 1];
    }
    const solved = new Array(size).fill(0);
    solved[size - 1] = rhs[size - 1] / diag[size - 1];
    for (let i = size - 2; i >= 0; i--) {
      solved[i] = (rhs[i] - upper[i] * solved[i + 1]) / diag[i];
    }
    for (let i = 0; i < size; i++) m[i + 1] = solved[i];
  }

  const segments = [];
  for (let i = 0; i < n - 1; i++) {
    segments.push({
      a: ys[i],
      b: (ys[i + 1] - ys[i]) / h[i] - (h[i] * (2 * m[i] + m[i + 1])) / 6,
      c: m[i] / 2,
      d: (m[i + 1] - m[i]) / (6 * h[i]),
    });
  }
  return segments;
}

/*
 * The two interior control points, from the shadows and highlights sliders.
 *
 * Shadows lift or crush the quarter tone, highlights recover or push the three
 * quarter tone. Both are clamped well short of the ends: a control point that
 * reaches 0 or 1 makes the spline flat there, which is a solid block of black
 * or white rather than a grade.
 */
function curvePoints(shadows, highlights) {
  return {
    p1: round(clamp(0.25 + slider(shadows) * RESPONSE.shadows, 0, 0.6), 3),
    p3: round(clamp(0.75 + slider(highlights) * RESPONSE.highlights, 0.45, 1), 3),
  };
}

// ---------- the grade, worked out once for both sides ----------

/*
 * Seven slider positions in, the numbers a grade actually consists of out.
 *
 * This is the shared description. Nothing downstream of it decides anything:
 * engine.cjs prints these numbers into filter arguments, preview.js loads the
 * same numbers into uniforms, and a test asserts the two ended up with the
 * same set. Any part of it that is null is a stage with nothing to do, which
 * both sides then leave out.
 *
 * The order of the stages is the grade, and it is not arbitrary:
 *
 *   1. Levels. The black and white points come first because contrast alone
 *      pivots on mid grey, which does nothing at all for footage whose
 *      highlights never reach mid grey in the first place.
 *   2. The curve, which shapes what is now a full range picture.
 *   3. White balance, as per channel gains.
 *   4. Exposure, contrast and saturation, which are one ffmpeg filter.
 *
 * A conversion LUT, when there is one, runs before all of it. That is what a
 * conversion LUT expects to see: the raw log footage, not something already
 * pushed around.
 */
function gradeCoefficients(grade) {
  const g = { ...DEFAULT_GRADE, ...(grade && typeof grade === 'object' ? grade : {}) };

  // 1. black and white points
  let levels = null;
  if (g.levels && num(g.levels.hi, 0) > num(g.levels.lo, 0)) {
    const lo = clamp(num(g.levels.lo, 0), 0, 0.9);
    const hi = clamp(num(g.levels.hi, 1), lo + 0.05, 1);
    levels = { lo: round(lo, 4), hi: round(hi, 4) };
  }

  // 2. shadows and highlights
  let curve = null;
  const sh = slider(g.shadows);
  const hl = slider(g.highlights);
  if (Math.abs(sh) > SLIDER_EPSILON || Math.abs(hl) > SLIDER_EPSILON) {
    const { p1, p3 } = curvePoints(g.shadows, g.highlights);
    const ys = [0, p1, p3, 1];
    curve = { p1, p3, xs: CURVE_X.slice(), ys, segments: splineSegments(CURVE_X, ys) };
  }

  // 3. temperature and tint
  let mix = null;
  const temp = slider(g.temperature);
  const tint = slider(g.tint);
  if (Math.abs(temp) > SLIDER_EPSILON || Math.abs(tint) > SLIDER_EPSILON) {
    mix = {
      rr: round(1 + temp * RESPONSE.temperature, 3),
      gg: round(1 - tint * RESPONSE.tint, 3),
      bb: round(1 - temp * RESPONSE.temperature, 3),
    };
  }

  // 4. exposure, contrast, saturation
  const ex = slider(g.exposure);
  const co = slider(g.contrast);
  const sa = slider(g.saturation);
  const eq = { gamma: null, brightness: null, contrast: null, saturation: null };
  if (Math.abs(ex) > SLIDER_EPSILON) {
    eq.gamma = round(1 + ex * RESPONSE.exposureGamma, 3);
    eq.brightness = round(ex * RESPONSE.exposureBrightness, 3);
  }
  if (Math.abs(co) > SLIDER_EPSILON) eq.contrast = round(1 + co * RESPONSE.contrast, 3);
  if (Math.abs(sa) > SLIDER_EPSILON) eq.saturation = round(1 + sa * RESPONSE.saturation, 3);
  const anyEq = eq.gamma !== null || eq.brightness !== null || eq.contrast !== null || eq.saturation !== null;

  return { levels, curve, mix, eq: anyEq ? eq : null };
}

/** Is this description going to do anything at all? */
function isIdentityGrade(coefficients) {
  const c = coefficients || {};
  return !c.levels && !c.curve && !c.mix && !c.eq;
}

// ---------- measuring the footage ----------

/*
 * A correction built straight from what was measured.
 *
 * The auto button has two quite different jobs and this is the first of them:
 * the footage is measured, and a correction is derived from the measurement
 * without ever appearing on a slider. It neutralises the color cast, opens up
 * a crushed contrast range and puts back the saturation that flat footage
 * lacks. It returns the same shape gradeCoefficients does, so the export and
 * the preview treat it identically.
 *
 * With nothing measured there is still an answer, because a person who pressed
 * auto wants something to happen: a gentle lift that flatters almost anything
 * and ruins nothing.
 */
/*
 * The black and white points the footage actually uses, in the 0 to 1 RGB
 * scale that colorlevels and the preview work in.
 *
 * Two things here were wrong once, and each clipped real pictures:
 * - signalstats' YLOW and YHIGH are the 10th and 90th percentiles, not the
 *   ends of the range. Stretched to black and white, they threw away the
 *   darkest and brightest tenth of every picture. YMIN and YMAX are the ends,
 *   so a stretch to them clips nothing that was not already clipped. The
 *   percentiles are still the fallback for stats measured before YMIN was.
 * - The codes are video range, black at 16 and white at 235. Divided by 255
 *   they put black at 0.063, which raised the black point of every correctly
 *   exposed clip and crushed its shadows. Full range footage (a photo) only
 *   ever reads as wider than 0 to 1 this way, which clamps to no stretch.
 */
const VIDEO_BLACK = 16;
const VIDEO_WHITE = 235;
function usedRange(st) {
  const darkest = num(st.ymin != null ? st.ymin : st.ylow, VIDEO_BLACK);
  const brightest = num(st.ymax != null ? st.ymax : st.yhigh, VIDEO_WHITE);
  const toRgb = (y) => (y - VIDEO_BLACK) / (VIDEO_WHITE - VIDEO_BLACK);
  // A hair of headroom at each end, so nothing sitting right at the edge lands
  // exactly on it.
  return {
    lo: clamp(toRgb(darkest) - 0.01, 0, 1),
    hi: clamp(toRgb(brightest) + 0.01, 0, 1),
    darkest,
    brightest,
  };
}

/*
 * When to refuse to fit.
 *
 * A fit stretches the used range of the picture over the whole video, so it is
 * only as good as the measurement it stands on. Three things make a measurement
 * not worth standing on, and each leaves the grade as it was recorded:
 *
 * - narrow: the used range is under FIT_MIN_RANGE of the scale. A black or white
 *   frame, a title card, a covered lens or camera black with its noise (codes
 *   16 to 30 is a seventh of the scale) all measure like this, and a stretch of
 *   it would blow the rest of the video out.
 * - disagree: the moments measured through the clip do not agree, either in how
 *   bright they are (their average luma differs by more than FIT_MAX_AVG_SPREAD
 *   codes) or in how much of the range they use (by more than
 *   FIT_MAX_WIDTH_SPREAD of the scale). No one number describes that video.
 * - unsure: fewer than FIT_MIN_MOMENTS could be measured because the length of
 *   the file is not known, so there is nothing to take a median of.
 */
const FIT_MIN_RANGE = 0.15;
const FIT_MAX_AVG_SPREAD = 90;
const FIT_MAX_WIDTH_SPREAD = 0.7;
const FIT_MIN_MOMENTS = 2;

function fitMedian(values) {
  const v = values.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/*
 * One measurement out of several moments of the clip: each figure is the median
 * of the moments that have one, so a single fade, flash or title card cannot be
 * the fit. The result is a stats object like any other, plus how many moments
 * stood behind it and, when it should not be fitted to, why (stats.refuse).
 * `knownLength` is false for a file with no duration in its header, which can
 * only be sampled blind.
 */
const FIT_STAT_KEYS = ['ymin', 'ylow', 'yavg', 'yhigh', 'ymax', 'uavg', 'vavg', 'satavg'];
function combineMoments(list, { knownLength = true } = {}) {
  const good = (Array.isArray(list) ? list : []).filter((m) => m && m.ylow != null && m.yhigh != null);
  if (!good.length) {
    const empty = {};
    for (const k of FIT_STAT_KEYS) empty[k] = null;
    return { ...empty, moments: 0, refuse: null };
  }
  const out = {};
  for (const k of FIT_STAT_KEYS) out[k] = fitMedian(good.map((m) => (m[k] == null ? NaN : m[k])));
  const avgs = good.map((m) => num(m.yavg, 128));
  const widths = good.map((m) => { const r = usedRange(m); return r.hi - r.lo; });
  const avgSpread = Math.max(...avgs) - Math.min(...avgs);
  const widthSpread = Math.max(...widths) - Math.min(...widths);
  out.neutral = combineNeutral(good.map((m) => m.neutral));
  out.moments = good.length;
  out.avgSpread = round(avgSpread, 1);
  out.widthSpread = round(widthSpread, 3);
  out.refuse = null;
  if (good.length < FIT_MIN_MOMENTS && !knownLength) out.refuse = 'unsure';
  else if (avgSpread > FIT_MAX_AVG_SPREAD || widthSpread > FIT_MAX_WIDTH_SPREAD) out.refuse = 'disagree';
  return out;
}

// The greys of several moments, the same way: the middle share of the picture
// that is grey, and the middle colour of those moments that have any grey.
function combineNeutral(list) {
  const seen = list.filter(Boolean);
  if (!seen.length) return null;
  const grey = seen.filter((n) => n.share > 0);
  const of = (k) => fitMedian(grey.map((n) => n[k]));
  return { share: fitMedian(seen.map((n) => n.share)), r: of('r'), g: of('g'), b: of('b'), bands: fitMedian(seen.map((n) => n.bands)) };
}

/** null when this measurement can be fitted to, otherwise 'narrow', 'disagree' or 'unsure'. */
function fitRefusal(stats) {
  const st = stats || {};
  if (st.ylow == null || st.yhigh == null) return null;
  if (st.refuse) return st.refuse;
  const { lo, hi } = usedRange(st);
  return hi - lo < FIT_MIN_RANGE ? 'narrow' : null;
}

/* Is there a measurement, and a fit to be made from it? Not the same as measured at all. */
function measuredFlat(stats) {
  return fitRefusal(stats) !== null;
}

/*
 * What to tell the person about the fit that was just made, so the words follow
 * what actually happened: fitted, refused and why, or nothing measured.
 */
function fitNote(stats, options) {
  const st = stats || {};
  if (st.ylow == null) return planWords.t('Nothing could be measured, so the sliders were left alone. Move them by hand.');
  const why = fitRefusal(st);
  if (why === 'narrow') return planWords.t('This footage uses so little of the range (a black or flat picture, or noise) that stretching it would wreck the rest of the video, so the sliders were left as they were. Move them by hand.');
  if (why === 'disagree') return planWords.t('Different parts of this video measure very differently, so no one fit suits it and the sliders were left as they were. Move them by hand.');
  if (why === 'unsure') return planWords.t('This file does not say how long it is, so too little of it could be measured to fit, and the sliders were left as they were. Move them by hand.');
  // Only the full correction reads the greys, so only it can say this.
  if (options && options.strength === 'fully' && oneColour(st)) {
    return planWords.t('This scene looks like mostly one colour, so its colour was left mostly alone. Temperature and tint are yours to move.');
  }
  const n = Number(st.moments) || 0;
  return n > 1
    ? planWords.t('Fitted to the middle of {n} moments measured through this footage. Every slider is still yours to move.', { n })
    : planWords.t('Fitted to what was measured in this footage. Every slider is still yours to move.');
}

function autoCorrection(stats) {
  const st = stats || {};
  // Nothing measured, or nothing worth fitting to: the gentle lift, no stretch.
  if (st.ylow == null || st.yhigh == null || measuredFlat(st)) {
    return {
      levels: null,
      curve: null,
      mix: null,
      eq: { gamma: null, brightness: null, contrast: 1.08, saturation: 1.15 },
    };
  }

  // The used range, stretched towards full. See usedRange for why it is the
  // real ends of the range and why the codes are not divided by 255.
  const { lo, hi } = usedRange(st);
  const stretched = hi - lo > 0.05 && (lo > 0.02 || hi < 0.95);
  const levels = stretched ? { lo: round(lo, 4), hi: round(hi, 4) } : null;

  /*
   * White balance, worked out against the stretch rather than before it.
   *
   * The stretch multiplies any color cast by exactly the factor it multiplies
   * contrast by, so a cast measured on the original footage is understated by
   * that factor once the stretch has run. Correcting against the raw
   * measurement leaves the cast half fixed.
   *
   * U is the blue difference and V the red difference, with 128 neutral:
   *   V - 128 is about (R - Y) * 0.877
   *   U - 128 is about (B - Y) * 0.492
   */
  const k = stretched ? 1 / Math.max(0.05, hi - lo) : 1;
  const vDev = (num(st.vavg, 128) - 128) * k;
  const uDev = (num(st.uavg, 128) - 128) * k;
  const rGain = clamp(1 - vDev / 0.877 / 255, 0.82, 1.2);
  const bGain = clamp(1 - uDev / 0.492 / 255, 0.82, 1.3);
  const mix = (Math.abs(rGain - 1) > SLIDER_EPSILON || Math.abs(bGain - 1) > SLIDER_EPSILON)
    ? { rr: round(rGain, 3), gg: 1, bb: round(bGain, 3) }
    : null;

  // Flat footage needs more color put back than footage that already has
  // some, so the saturation figure is picked off the measurement rather than
  // being the same lift for everything.
  const saturation = num(st.satavg, 20) < 12 ? 1.28 : 1.12;

  return {
    levels,
    curve: null,
    mix,
    eq: { gamma: 1.02, brightness: null, contrast: 1.05, saturation },
  };
}

/*
 * Colour cast: how strongly the automatic grade corrects it.
 *
 * The measurement is the average chroma of the picture, U and V with 128
 * neutral. Grey world: a picture of everything has no colour on average, so
 * whatever average colour there is, is the light.
 *
 * GENTLY is the grade as it was. The temperature slider is worked out from
 * the deviations as measured on the original footage. The levels stretch then
 * multiplies the cast by the same factor it multiplies contrast by, so the
 * correction arrives about a quarter of the size it needed to be on flat
 * footage and well short on any footage.
 *
 * FULLY reads the cast off the picture's greys only, at three brightnesses that
 * have to agree (neutralColour), and takes
 * it out of them, against the stretch, with both white balance sliders
 * (temperature for red against blue, tint for green). A light or a camera that
 * is off tints what should be grey; a lawn, the sea or a sunset sky is its own
 * colour and says nothing about the light, so it is not counted, and a picture
 * with next to no grey in it gets no colour correction at all.
 *
 * The one thing it will not do is iron out a gentle warmth, which is very often
 * the point of the shot (golden hour, a lamp lit room). So how strong a cast
 * has to be depends on its hue, sliding from one pair of thresholds to the
 * other as the hue turns (warmth), so there is no step anywhere:
 *
 *   orange and near it   nothing under CAST_FLOOR, all of it from CAST_FULL
 *   blue, green, magenta  nothing under COOL_FLOOR, all of it from COOL_FULL
 *
 * The share of the correction rises between floor and full, and fades in the
 * same way as the greys grow from GREY_MIN to GREY_FULL of the picture.
 *
 * All the thresholds are ratios of the strongest to the weakest channel of the
 * greys' average colour, as recorded. How they were chosen is in SWITCHES.md
 * and in the tests that measure generated clips.
 */
const CAST_STRENGTHS = ['fully', 'gently'];
// The warm thresholds: the strongest to the weakest channel of the greys'
// average colour, as recorded. A ratio rather than chroma codes, so a dark
// frame and a bright one with the same cast read the same.
const CAST_FLOOR = 1.2;
const CAST_FULL = 1.4;
// The same for every cast that is not a warmth.
const COOL_FLOOR = 1.04;
const COOL_FULL = 1.1;
// A pixel counts as grey up to this saturation ((max - min) / max), counts for
// less and less above it, and not at all from the second figure. The second is
// where the greys under a strong cast still are (a red to blue ratio of 1.7 is
// a saturation of about 0.43); a lawn or open sea is well past it.
const GREY_SATURATION = [0.25, 0.48];
// And only between these levels of its strongest channel, out of 255: below is
// noise, above is clipped, and neither says what colour the light is.
const GREY_DARK = [24, 40];
const GREY_BRIGHT = [240, 252];
// The share of the picture that has to be grey before any cast is corrected,
// and from which all of it is.
const GREY_MIN = 0.04;
const GREY_FULL = 0.08;
// The least brightness range, out of 255, that the three bands divide.
const BAND_SPAN = 96;
// How much of the greys, and of the picture, a band needs to have a say.
const BAND_OF_GREYS = [0.05, 0.15];
const BAND_OF_PICTURE = [0.003, 0.01];
// The most either slider is moved when only two bands agree.
const CAST_UNSURE_SLIDER = 33;
// The whole travel of the slider and no more. A cast that needs more than that
// (a red to blue ratio past about 1.5 once stretched) is left as far corrected
// as the slider can go, and the person has saturation for the rest.
const CAST_MAX_SLIDER = SLIDER_MAX;

function gentleCastTemperature(st) {
  // A cast shows up as V above neutral for warm, U below neutral for short of
  // blue, and the temperature slider moves against both at once.
  const vDev = num(st.vavg, 128) - 128;
  const uDev = num(st.uavg, 128) - 128;
  return Math.round(clamp((-vDev + uDev) * 1.1, -45, 45));
}

/*
 * The picture's average colour as red, green and blue, 0 to 1, from the
 * measured average luma and chroma. Averages go through the colour matrix
 * unchanged (it is linear), so this is exactly the average of the picture's
 * own red, green and blue. Video range, BT.709, which is what footage that
 * says what it is, and nearly all of it is HD, is read with. Negative or
 * zero averages are held a hair above zero so a ratio is always a number.
 */
function averageColour(st) {
  const y = (num(st.yavg, 126) - VIDEO_BLACK) / (VIDEO_WHITE - VIDEO_BLACK);
  const u = (num(st.uavg, 128) - 128) / 224;
  const v = (num(st.vavg, 128) - 128) / 224;
  const floor = (n) => Math.max(0.005, n);
  return {
    r: floor(y + 1.5748 * v),
    g: floor(y - 0.1873 * u - 0.4681 * v),
    b: floor(y + 1.8556 * u),
  };
}

/**
 * What the greys in a picture say about its light, from its pixels as packed
 * RGB bytes: { share, r, g, b, bands }. Null for no pixels at all.
 *
 * A cast tints what should be grey at every brightness alike, shadows, middles
 * and highlights, by the same ratio. A sky or a lawn is one colour at one
 * brightness. So the greys are split into three bands of the picture's own
 * brightness range (held to at least BAND_SPAN, so that a flat picture stays
 * one band), and `bands`, 0 to 3, is how many of them hold enough grey and are
 * tinted the same way. r, g and b (0 to 1, null with no grey) are the colour of
 * those that agree, each band counting the same; `share` is how much of the
 * picture counted as grey.
 */
function neutralColour(rgb) {
  const count = rgb ? Math.floor(rgb.length / 3) : 0;
  if (!count) return null;
  const rise = (value, [from, to]) => clamp((value - from) / (to - from), 0, 1);

  // The range the picture uses, leaving out its darkest and brightest 2 percent.
  const levels = new Array(256).fill(0);
  const level = (i) => Math.round((rgb[i] + rgb[i + 1] + rgb[i + 2]) / 3);
  for (let i = 0; i < count * 3; i += 3) levels[level(i)]++;
  const percentile = (share) => {
    let seen = 0;
    for (let v = 0; v < 256; v++) {
      seen += levels[v];
      if (seen >= count * share) return v;
    }
    return 255;
  };
  const low = percentile(0.02);
  const span = Math.max(BAND_SPAN, percentile(0.98) - low);
  const start = Math.min(low, 255 - span);

  const bands = [0, 1, 2].map(() => ({ w: 0, sum: [0, 0, 0] }));
  for (let i = 0; i < count * 3; i += 3) {
    const r = rgb[i];
    const g = rgb[i + 1];
    const b = rgb[i + 2];
    const max = Math.max(r, g, b);
    if (!max) continue;
    const weight = (1 - rise((max - Math.min(r, g, b)) / max, GREY_SATURATION))
      * rise(max, GREY_DARK) * (1 - rise(max, GREY_BRIGHT));
    const band = bands[clamp(Math.floor(((level(i) - start) / span) * 3), 0, 2)];
    band.w += weight;
    band.sum[0] += weight * r;
    band.sum[1] += weight * g;
    band.sum[2] += weight * b;
  }
  const w = bands.reduce((a, band) => a + band.w, 0);
  if (!w) return { share: 0, r: null, g: null, b: null, bands: 0 };

  // Each band's tint as two log ratios, which a cast leaves the same whatever
  // the brightness, and how much the band has to say: enough of the greys, and
  // enough of the picture.
  const read = bands.filter((band) => band.w > 0).map((band) => {
    const colour = band.sum.map((v) => Math.max(0.5, v / band.w) / 255);
    return {
      colour,
      tint: [Math.log(colour[0] / colour[1]), Math.log(colour[2] / colour[1])],
      says: rise(band.w / w, BAND_OF_GREYS) * rise(band.w / count, BAND_OF_PICTURE),
    };
  });
  const said = read.reduce((a, band) => a + band.says, 0);
  const middle = [0, 1].map((k) => read.reduce((a, band) => a + band.says * band.tint[k], 0) / (said || 1));
  const size = Math.hypot(...middle);
  for (const band of read) {
    const off = Math.hypot(band.tint[0] - middle[0], band.tint[1] - middle[1]);
    band.counts = band.says * (1 - rise(off, [0.03 + 0.4 * size, 0.06 + 0.9 * size]));
  }
  const agreeing = read.reduce((a, band) => a + band.counts, 0);
  const [r, g, b] = [0, 1, 2].map((k) => (agreeing
    ? read.reduce((a, band) => a + band.counts * band.colour[k], 0) / agreeing
    : bands.reduce((a, band) => a + band.sum[k], 0) / w / 255));
  return { share: w / count, r, g, b, bands: agreeing };
}

/*
 * Is this a picture of mostly one colour that was therefore left mostly alone:
 * a clear colour on average, and fewer than two brightness bands of greys
 * saying it is the light?
 */
function oneColour(stats) {
  const st = stats || {};
  const n = st.neutral;
  if (!n || st.uavg == null) return false;
  const { r, g, b } = averageColour(st);
  if (Math.max(r, g, b) / Math.min(r, g, b) < CAST_FLOOR) return false;
  return !(n.share >= GREY_FULL && n.bands >= 2);
}

/** The colour a cast is read from: the greys where there are any, else the whole average. */
function castColour(st) {
  const n = st && st.neutral;
  return n && n.share > 0 && n.r > 0 && n.g > 0 && n.b > 0 ? n : averageColour(st);
}

/**
 * How big the cast is as recorded: the strongest channel over the weakest (1 is
 * neutral, 1.2 is a tinge, 1.7 is a colour you would notice from across the
 * room).
 */
function castSize(st) {
  const { r, g, b } = castColour(st);
  return Math.max(r, g, b) / Math.min(r, g, b);
}

/*
 * How far a cast's hue points to the warm side, 0 to 1: all the way within 30
 * degrees of orange (red to yellow), not at all from 90 degrees off it (green,
 * cyan, blue, magenta), and in proportion between.
 */
function warmth({ r, g, b }) {
  const hue = (Math.atan2((Math.sqrt(3) / 2) * (g - b), r - (g + b) / 2) * 180) / Math.PI;
  const off = Math.abs(((hue - 30 + 540) % 360) - 180);
  return clamp((90 - off) / 60, 0, 1);
}

/** The share of the correction to make for a cast this size, 0 to 1. */
function castShare(size, floor = CAST_FLOOR, full = CAST_FULL) {
  return clamp((size - floor) / (full - floor), 0, 1);
}

/*
 * The temperature and tint that make the greys grey, or the share of them that
 * castShare and the amount of grey allow. Measured after the stretch (the
 * levels stage takes the same black and white off every channel before the mix
 * runs). The mix multiplies red, green and blue; the temperature slider gives
 * red what it takes from blue, so the grey aimed at is the level where those
 * two gains average 1, and tint brings green to the same level.
 */
function fullCastBalance(st, range, stretched) {
  const none = { temperature: 0, tint: 0 };
  const c = st.neutral;
  if (!c || !(c.share > GREY_MIN) || !(c.r > 0 && c.g > 0 && c.b > 0)) return none;
  const warm = warmth(c);
  const between = (cool, warmer) => cool + (warmer - cool) * warm;
  // Nothing from one band, all of it from two; and the sliders' whole travel
  // only when all three agree, so a misreading can never go to the end.
  const bands = num(c.bands, 0);
  const share = castShare(castSize(st), between(COOL_FLOOR, CAST_FLOOR), between(COOL_FULL, CAST_FULL))
    * clamp((c.share - GREY_MIN) / (GREY_FULL - GREY_MIN), 0, 1)
    * clamp(bands - 1, 0, 1);
  if (share === 0) return none;
  const after = (n) => (stretched ? Math.max(0.005, (n - range.lo) / Math.max(0.05, range.hi - range.lo)) : n);
  // Held to what the sliders could ever answer: greys sitting on the black
  // point would otherwise read as a cast many times their real one.
  const red = clamp(after(c.r) / after(c.g), 0.6, 1.7);
  const blue = clamp(after(c.b) / after(c.g), 0.6, 1.7);
  const green = (2 * red * blue) / (red + blue);
  const most = CAST_UNSURE_SLIDER + (CAST_MAX_SLIDER - CAST_UNSURE_SLIDER) * clamp(bands - 2, 0, 1);
  const slid = (amount, response) => Math.round(clamp((amount * share / response) * SLIDER_MAX, -most, most)) || 0;
  return {
    temperature: slid(green / red - 1, RESPONSE.temperature),
    tint: slid(1 - green, RESPONSE.tint),
  };
}

/*
 * A correction put onto the sliders instead of applied behind them.
 *
 * The auto button's other job, and the more useful one: it works out where the
 * seven sliders would have to sit, hands them back, and then everything is
 * adjustable by hand from a starting point that already fits the footage.
 *
 * The black and white points do the heavy lifting, so the sliders that ride on
 * top of them stay gentle. Pushing both hard is how auto grades come out
 * looking processed.
 */
function autoGrade(stats, options) {
  const st = stats || {};
  // How strongly a colour cast is corrected: 'fully' or 'gently' (CAST_STRENGTHS).
  // Left out it is 'gently', the grade as it always was, so a caller that has
  // not heard of the switch gets what it always got. The command line and the
  // window pass the product's default from switches.js.
  const strength = options && options.strength === 'fully' ? 'fully' : 'gently';
  if (st.ylow == null) return { ...DEFAULT_GRADE };

  const ylow = num(st.ylow, 16);
  const yhigh = num(st.yhigh, 235);
  const yavg = num(st.yavg, 128);
  const range = usedRange(st);

  // The same guard autoCorrection has (see fitRefusal). A measure that is narrow,
  // or that the moments of the clip disagree about, is a fade, noise, a title
  // card or a lens cap, not a picture to fit: stretching it would put levels a
  // hair apart and exposure at the end of its travel, for the whole video.
  // Nothing was learned, so nothing is moved.
  if (measuredFlat(st)) return { ...DEFAULT_GRADE };

  const g = { ...DEFAULT_GRADE };
  // Levels only where the picture leaves room to stretch; footage that already
  // spans the range gets no stage rather than a {0, 1} that does nothing.
  const stretched = range.lo > 0.02 || range.hi < 0.95;
  g.levels = stretched ? { lo: round(range.lo, 4), hi: round(range.hi, 4) } : null;

  // How bright the picture will be once the stretch has run, which is what the
  // exposure slider has to answer to rather than the brightness as measured.
  const stretchedAvg = stretched
    ? ((yavg - range.darkest) / Math.max(1, range.brightest - range.darkest)) * 255
    : yavg;
  g.exposure = Math.round(clamp((115 - stretchedAvg) * 0.35, -30, 45));
  g.contrast = 8;
  g.shadows = Math.round(clamp((ylow - 16) * -0.35, -20, 20));
  g.highlights = Math.round(clamp((235 - yhigh) * 0.08, -20, 25));

  if (strength === 'fully') Object.assign(g, fullCastBalance(st, range, stretched));
  else g.temperature = gentleCastTemperature(st);
  g.saturation = Math.round(clamp(num(st.satavg, 20) < 12 ? 28 : 12, 0, 45));
  return g;
}

// ---------- looks ----------

/*
 * A look, with its ffmpeg side and its shader side worked out together.
 *
 * Returns null for no look at all, so both sides can skip the whole stage
 * rather than each testing for the name.
 */
function lookCoefficients(name) {
  const key = name == null ? DEFAULT_LOOK : String(name);
  const look = LOOKS[key];
  if (!look || key === 'none') return null;

  return {
    name: key,
    label: look.label,
    chromaShiftPx: num(look.chromaShiftPx, 0),
    chromaLiftPx: num(look.chromaLiftPx, 0),
    blurSigma: num(look.blurSigma, 0),
    // The strength ffmpeg is given, and the same strength as the shader needs
    // it. One is derived from the other so they cannot be set separately.
    noise: num(look.noise, 0),
    noiseFlags: look.noiseFlags || 't',
    noiseAmplitude: round(num(look.noise, 0) / NOISE_SCALE, 4),
    scanlinePeriod: num(look.scanlinePeriod, 0),
    scanlineDepth: round(num(look.scanlineDepth, 0), 3),
    saturation: round(num(look.saturation, 1), 3),
    contrast: round(num(look.contrast, 1), 3),
    vignette: !!look.vignette,
    vignetteAngle: look.vignetteAngle || null,
  };
}

// ---------- paths, and the promise attached to them ----------

/*
 * Path handling written out by hand, because this file cannot pull in
 * node:path and still load in a browser. It only ever has to take a name off
 * the end and put one back on, in either separator.
 */
function baseName(p) {
  const s = String(p == null ? '' : p);
  const cut = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  return cut < 0 ? s : s.slice(cut + 1);
}

function dirName(p) {
  const s = String(p == null ? '' : p);
  const cut = Math.max(s.lastIndexOf('/'), s.lastIndexOf('\\'));
  if (cut < 0) return '';
  return cut === 0 ? s.slice(0, 1) : s.slice(0, cut);
}

// A leading dot is part of the name, not an extension: ".cube" is a file
// called ".cube" and stripping it would leave nothing to build a name from.
function stem(name) {
  const cut = name.lastIndexOf('.');
  return cut > 0 ? name.slice(0, cut) : name;
}

function extName(p) {
  const name = baseName(p);
  const cut = name.lastIndexOf('.');
  return cut > 0 ? name.slice(cut).toLowerCase() : '';
}

function joinPath(dir, name) {
  if (!dir) return name;
  const sep = dir.indexOf('\\') >= 0 && dir.indexOf('/') < 0 ? '\\' : '/';
  const trimmed = dir.replace(/[\\/]+$/, '');
  return `${trimmed}${sep}${name}`;
}

// Two paths are the same file if they differ only by separator, by a doubled
// slash, or by case. The last one is the one that bites: macOS and Windows
// both treat CLIP.MP4 and clip.mp4 as one file, so a comparison that respects
// case would happily overwrite the original.
function normPath(p) {
  return String(p == null ? '' : p)
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .replace(/(^|\/)\.\//g, '$1')
    .replace(/\/+$/, '')
    .toLowerCase();
}

/**
 * Every file a job reads.
 *
 * The list the output has to stay away from. It is a function rather than a
 * field so it cannot fall out of step with the job it describes, and so that
 * adding a third kind of input later cannot leave one enforcement point
 * checking two of them.
 */
function inputPaths(job) {
  const j = job || {};
  return [j.video, j.lut].filter((p) => typeof p === 'string' && p !== '');
}

/**
 * Is this name one Windows keeps for a device (CON, PRN, AUX, NUL, COM1-9,
 * LPT1-9), with or without an extension and in any case?
 *
 * Writing to one writes to the device, not a file, so the encode "succeeds"
 * and the video is gone. Refused on every platform, because a script written
 * on a Mac may well be run on Windows. Windows also ignores trailing dots and
 * spaces, so "nul. " is NUL too.
 */
function isDeviceName(outPath) {
  if (typeof outPath !== 'string') return false;
  // Windows reads a name only up to its first dot and ignores spaces before
  // it, so "CON .mp4" and "con.take2.mp4" open the device as surely as "CON".
  // The same rule in every tool, so a name refused by one is refused by all.
  const head = outPath.split(/[\\/]/).pop().split('.')[0].replace(/ +$/, '');
  return /^(con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³])$/i.test(head);
}

/**
 * Is this path safe to write to, given everything the job reads from?
 *
 * This is the cheap form of the promise, exported so the engine and anything
 * else that writes can each assert it themselves rather than trusting that
 * whoever built the path got it right.
 */
function isSafeOutput(outPath, sources) {
  // Anything that is not a string is not a path, and a caller handing this a
  // number or an undefined has lost track of something. Refusing is the only
  // answer that cannot end in an overwrite.
  if (typeof outPath !== 'string') return false;
  const target = normPath(outPath);
  if (!target) return false;
  const list = Array.isArray(sources) ? sources : [sources];
  return !list.some((input) => {
    const source = normPath(input);
    return source && source === target;
  });
}

/**
 * Where the graded file goes.
 *
 * Named after the video, so a person can tell what it came from, suffixed so
 * it can never be the file it came from, and numbered up until it lands on a
 * name nothing is using: clip-graded.mp4, then clip-graded 2.mp4, the one
 * clash style every tool in the family uses. `exists` is passed in rather than pulled in: this
 * file has no filesystem, and it lets the tests drive collisions that would
 * otherwise need real files on a disk.
 *
 * Two rules, and they are not equal. Never returning a file the job reads is
 * absolute. Never returning something that already exists is honoured as far
 * as it can be, but if `exists` claims every name in the world is taken then
 * no path satisfies it, and refusing to return one at all would be worse than
 * returning a name nothing sane could be using.
 */
function outputPath(videoSrc, dir, ext, exists, sources) {
  const src = String(videoSrc == null ? '' : videoSrc);
  const folder = dir || dirName(src);
  const suffix = String(ext == null || ext === '' ? '.mp4' : ext);
  const dotted = suffix.charAt(0) === '.' ? suffix : `.${suffix}`;
  // An unnamed source still needs somewhere to go, and "video" is at least true.
  // A name that is only an extension (".mp4") would come out hidden, so
  // the dots in front are not part of what it is named after.
  const base = stem(baseName(src)).replace(/^\.+/, '') || 'video';

  const taken = (Array.isArray(sources) ? sources.slice() : []).concat([src]);
  const isTaken = typeof exists === 'function' ? exists : () => false;
  const free = (candidate) => isSafeOutput(candidate, taken) && !isTaken(candidate);

  for (let n = 1; n < 1000; n++) {
    const name = n === 1 ? `${base}-graded${dotted}` : `${base}-graded ${n}${dotted}`;
    const candidate = joinPath(folder, name);
    if (free(candidate)) return candidate;
  }

  // A thousand collisions means `exists` is not telling the truth. Fall back to
  // something no ordinary naming scheme produces, and keep the absolute rule.
  for (let n = 0; n < 1000; n++) {
    const candidate = joinPath(folder, `${base}-graded ${Date.now()}-${n}${dotted}`);
    if (isSafeOutput(candidate, taken)) return candidate;
  }
  return joinPath(folder, `${base}-graded ${Date.now()}-x${dotted}`);
}

/** Where a job's graded video goes, given the format it asked for. */
function outputPathFor(job, exists) {
  const j = job || {};
  const out = j.output || {};
  const shape = OUTPUT_FORMATS[out.format] || OUTPUT_FORMATS[DEFAULT_FORMAT];
  return outputPath(j.video, out.dir, shape.ext, exists, inputPaths(j));
}

// ---------- validation ----------

/**
 * Everything wrong with a job, phrased for a person rather than for a log.
 *
 * An error means it would fail or produce nonsense. A warning means it will
 * work but not the way the numbers say, usually because something had to be
 * clamped or fell back. Nothing here throws: somebody halfway through setting
 * a job up should see what is still missing, not an exception.
 */
function validate(job, measurements) {
  const problems = [];
  const j = job || {};
  const m = measurements || {};
  const out = j.output || {};
  const stats = m.stats || null;

  if (!j.video) {
    problems.push({ level: 'error', message: planWords.t('There is no video to grade yet.') });
  }

  // ---- the conversion LUT ----
  if (j.lut) {
    if (LUT_EXTENSIONS.indexOf(extName(j.lut)) < 0) {
      problems.push({
        level: 'error',
        message: planWords.t('{name} is not a LUT this can read. It reads {extensions} files.', { name: baseName(j.lut), extensions: LUT_EXTENSIONS.join(' and ') }),
      });
    }
    if (j.grade === 'auto') {
      /*
       * A real trap, and one the app this came from avoided only by never
       * letting the two be chosen together. The measurement is taken from the
       * file as it sits on disk, which is the log picture. The LUT runs before
       * the grade, so by the time the correction is applied the picture it was
       * derived from no longer exists.
       */
      problems.push({
        level: 'warning',
        message: planWords.t('The automatic correction was worked out from the footage before the LUT converts it, so it will be aimed at the wrong picture. Convert first, then measure.'),
      });
    }
  }

  // ---- the grade ----
  if (j.grade === 'auto') {
    if (!stats) {
      problems.push({
        level: 'warning',
        message: planWords.t('Nothing has been measured yet, so the automatic correction will fall back to a gentle lift rather than something fitted to this footage.'),
      });
    }
  } else if (j.grade && typeof j.grade === 'object') {
    for (const name of SLIDERS) {
      if (j.grade[name] == null) continue;
      const v = num(j.grade[name], NaN);
      if (!Number.isFinite(v)) {
        problems.push({ level: 'error', message: planWords.t('The {name} setting is not a number.', { name }) });
      } else if (v < SLIDER_MIN || v > SLIDER_MAX) {
        problems.push({
          level: 'error',
          message: planWords.t('{name} is set to {value}, outside the {min} to {max} these run between.', { name, value: v, min: SLIDER_MIN, max: SLIDER_MAX }),
        });
      }
    }

    const levels = j.grade.levels;
    if (levels) {
      const lo = num(levels.lo, NaN);
      const hi = num(levels.hi, NaN);
      if (!Number.isFinite(lo) || !Number.isFinite(hi)) {
        problems.push({ level: 'warning', message: planWords.t('The black and white points are not numbers, so the range will be left as it is.') });
      } else if (hi <= lo) {
        problems.push({ level: 'warning', message: planWords.t('The white point is at or below the black point, so the range will be left as it is.') });
      } else if (lo < 0 || hi > 1) {
        problems.push({ level: 'warning', message: planWords.t('The black and white points sit outside the picture, so they will be pulled back to its edges.') });
      } else if (hi - lo < 0.05) {
        problems.push({ level: 'warning', message: planWords.t('The black and white points are almost on top of each other, so they will be opened out to keep the picture from going to solid black and white.') });
      }
    }
  } else if (j.grade != null) {
    problems.push({ level: 'error', message: planWords.t('"{grade}" is not a grade.', { grade: j.grade }) });
  }

  // ---- the look ----
  if (j.look != null && !LOOKS[j.look]) {
    problems.push({
      level: 'warning',
      message: planWords.t('"{look}" is not one of the looks, so the picture will be left as graded.', { look: j.look }),
    });
  }

  // ---- what was measured ----
  if (stats && stats.ylow != null && stats.yhigh != null) {
    const lo = num(stats.ylow, 0);
    const hi = num(stats.yhigh, 255);
    if (hi - lo < 20) {
      problems.push({
        level: 'warning',
        message: planWords.t('There is almost no range in this footage, so anything opening it out will bring the noise up with it.'),
      });
    }
  }

  // ---- where it is going ----
  if (out.format != null && !OUTPUT_FORMATS[out.format]) {
    problems.push({ level: 'error', message: planWords.t('"{format}" is not a format this can write.', { format: out.format }) });
  }
  if (out.path != null && !isSafeOutput(out.path, inputPaths(j))) {
    problems.push({
      level: 'error',
      message: planWords.t('That would write over one of the files this is reading. Originals are only ever read.'),
    });
  }

  return problems;
}

const planApi = {
  SLIDERS,
  SLIDER_MIN,
  SLIDER_MAX,
  DEFAULT_GRADE,
  RESPONSE,
  CURVE_X,
  LOOKS,
  DEFAULT_LOOK,
  NOISE_SCALE,
  OUTPUT_FORMATS,
  DEFAULT_FORMAT,
  LUT_EXTENSIONS,
  DEFAULT_JOB,
  splineSegments,
  curvePoints,
  gradeCoefficients,
  isIdentityGrade,
  autoCorrection,
  autoGrade,
  GRAIN_CAP,
  GRAIN_SIZES,
  grainCapKbps,
  sizeLimit,
  CAST_STRENGTHS,
  CAST_FLOOR,
  CAST_FULL,
  COOL_FLOOR,
  COOL_FULL,
  GREY_MIN,
  GREY_FULL,
  CAST_UNSURE_SLIDER,
  neutralColour,
  oneColour,
  warmth,
  CAST_MAX_SLIDER,
  castSize,
  castShare,
  measuredFlat,
  fitRefusal,
  saveFilters,
  nameWithExtension,
  fitNote,
  combineMoments,
  FIT_MIN_RANGE,
  lookCoefficients,
  inputPaths,
  isSafeOutput,
  isDeviceName,
  outputPath,
  outputPathFor,
  validate,
  useWords,
  words,
};

/*
 * Guarded so the same file can be pulled into a window with a <script> tag,
 * where there is no module object to assign to. Nothing declared at the top
 * level here may share a name with anything at the top level of preview.js,
 * because two script tags share one global scope, and a clash there is a
 * SyntaxError that stops the second file loading rather than a shadowed
 * variable nobody notices. Two sibling apps hit exactly that, with a variable
 * called `api` in both files. A test loads both into one scope to prove it
 * cannot happen here.
 */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = planApi;
} else if (typeof window !== 'undefined') {
  window.JustColorPlan = planApi;
}
