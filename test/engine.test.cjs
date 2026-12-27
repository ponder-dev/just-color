'use strict';

/*
 * Golden tests for the filter chain, and the agreement test between the two
 * implementations of the grade.
 *
 *   node test/engine.test.cjs
 *
 * buildRender is pure, so this needs no ffmpeg, no graphics card and no files.
 * It asserts the exact arguments the app would run, character for character.
 *
 * That exactness is the point. A color bug does not throw: it produces a
 * video that is the wrong color, and by the time anybody notices the export
 * has finished and the settings that produced it have been changed. Everything
 * pinned here is a change somebody has to make on purpose and explain.
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const plan = require('../src/plan.js');
const engine = require('../src/engine.cjs');

/*
 * preview.js is browser side and pulls in nothing, so it is loaded the way a
 * window loads it: both files into one scope, in the order the page lists
 * them. That is also the only honest way to test it, since a require would be
 * testing a route the app never takes.
 */
const preview = (() => {
  const scope = { window: {}, console };
  vm.createContext(scope);
  for (const name of ['plan.js', 'preview.js']) {
    const file = path.join(__dirname, '..', 'src', name);
    vm.runInContext(fs.readFileSync(file, 'utf8'), scope, { filename: name });
  }
  return scope.window.JustColorPreview;
})();

/*
 * An array that came out of preview.js came out of another realm, so its
 * prototype is not this file's Array. deepEqual compares prototypes and would
 * report two identical lists of numbers as different. Copying it across is not
 * papering over anything: the numbers are the whole of what is being asserted.
 */
const sameRealm = (a) => Array.from(a);

// Flat, dark, slightly warm footage: a crushed range, a red lean and almost no
// color in it. That is what log footage looks like before it is converted.
const FLAT = { ylow: 20, yavg: 90, yhigh: 200, uavg: 120, vavg: 136, satavg: 8 };

const measured = (over = {}) => ({
  width: 1920, height: 1080, duration: 60, fps: 30, hasAudio: true, stats: null, ...over,
});

const job = (over = {}) => ({ video: '/clips/a.mp4', lut: null, grade: null, look: 'none', ...over });

/*
 * The video filter chain, split back into its stages so a failure reads.
 *
 * Not a plain split on the comma: a path inside a filter argument has its own
 * commas escaped, and splitting on those would cut a LUT name in half. The one
 * place that matters is the only place a person's own filename ends up in the
 * chain, which is exactly where it would be missed.
 */
function stages(built) {
  return built.filter.split(/(?<!\\),/);
}

/** One slider moved, compiled all the way to the filters it becomes. */
function filtersFor(grade) {
  return engine.buildGradeFilters(plan.gradeCoefficients(grade));
}

// ---------- the whole command, once ----------

test('the plainest possible job is the whole command', () => {
  const built = engine.buildRender(job(), measured());

  assert.deepEqual(built.args, [
    '-hide_banner', '-nostats', '-progress', 'pipe:1', '-y',
    '-i', '/clips/a.mp4',
    // Nothing was asked for, so the only stage is the format the encoder wants.
    '-vf', 'format=yuv420p',
    // Every frame at the time it had, never laid on an even grid.
    '-fps_mode', 'passthrough', '-enc_time_base:v', 'demux',
    '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p',
    '-c:a', 'copy',
    '-movflags', '+faststart',
  ]);
  assert.equal(built.durationSec, 60);
});

test('an ffmpeg too old for the timing words is given its own', () => {
  const args = engine.buildRender(job(), measured(), { oldTiming: true }).args;
  assert.deepEqual(args.slice(args.indexOf('-vsync'), args.indexOf('-vsync') + 2), ['-vsync', '0']);
  assert.ok(!args.includes('-fps_mode') && !args.includes('-enc_time_base:v'));
});

test('with a timecode, only the old timing words leave the timecode track for later', () => {
  const tc = measured({ timecode: '10:00:00:00' });
  const later = (opts, m = tc) => engine.buildRender(job(), m, opts).args.join(' ').includes('-write_tmcd 0');
  assert.ok(later({ oldTiming: true, out: '/clips/b.mov' }));
  assert.ok(later({ oldTiming: true, out: '/clips/b.mp4' }));
  assert.ok(!later({ oldTiming: true, out: '/clips/b.mkv' }), 'an MKV has no such track');
  assert.ok(!later({ oldTiming: true, out: '/clips/b.mov' }, measured()), 'no timecode');
  assert.ok(!later({ out: '/clips/b.mov' }), 'a newer ffmpeg writes it in the one run');
});

test('a video with no sound gets no audio stream rather than an empty one', () => {
  const built = engine.buildRender(job(), measured({ hasAudio: false }));
  assert.ok(built.args.includes('-an'));
  assert.ok(!built.args.includes('-c:a'));
});

test('the sound can be re-encoded when copying it will not fit the container', () => {
  const built = engine.buildRender(job(), measured(), { audio: 'aac' });
  assert.deepEqual(built.args.slice(built.args.indexOf('-c:a')), ['-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart']);
});

test('several sound tracks are each named, and an uneven frame rate is encoded without B-frames', () => {
  const args = engine.buildRender(job(), measured({ audioTracks: [1, 2], textSubtitle: 3 })).args;
  assert.deepEqual(args.slice(args.indexOf('-map'), args.indexOf('-vf')), ['-map', '0:V:0', '-map', '0:1', '-map', '0:2']);
  const mkv = engine.buildRender(job(), measured({ audioTracks: [1, 2], textSubtitle: 3 }), { out: '/clips/b.mkv' }).args;
  assert.ok(mkv.includes('0:3'), 'an MKV keeps the text subtitles it had');
  assert.ok(!engine.buildRender(job(), measured({ audioTracks: [1] })).args.includes('-map'));
  assert.ok(!args.includes('-bf'));
  const uneven = engine.buildRender(job(), measured({ variableRate: true })).args;
  assert.equal(uneven[uneven.indexOf('-bf') + 1], '0');
});

test('a job with no video is refused rather than run', () => {
  assert.throws(() => engine.buildRender({}, measured()), /no video to grade/);
});

// ---------- every slider, at both ends, as ffmpeg sees it ----------

test('exposure is a gamma and a nudge of brightness', () => {
  assert.deepEqual(filtersFor({ exposure: 100 }), ['eq=gamma=1.750:brightness=0.080']);
  assert.deepEqual(filtersFor({ exposure: -100 }), ['eq=gamma=0.250:brightness=-0.080']);
});

test('contrast is one eq parameter', () => {
  assert.deepEqual(filtersFor({ contrast: 100 }), ['eq=contrast=1.450']);
  assert.deepEqual(filtersFor({ contrast: -100 }), ['eq=contrast=0.550']);
});

test('saturation is one eq parameter', () => {
  assert.deepEqual(filtersFor({ saturation: 100 }), ['eq=saturation=1.800']);
  assert.deepEqual(filtersFor({ saturation: -100 }), ['eq=saturation=0.200']);
});

test('temperature and tint are channel gains', () => {
  assert.deepEqual(filtersFor({ temperature: 100 }), ['colorchannelmixer=rr=1.220:gg=1.000:bb=0.780']);
  assert.deepEqual(filtersFor({ temperature: -100 }), ['colorchannelmixer=rr=0.780:gg=1.000:bb=1.220']);
  assert.deepEqual(filtersFor({ tint: 100 }), ['colorchannelmixer=rr=1.000:gg=0.850:bb=1.000']);
  assert.deepEqual(filtersFor({ tint: -100 }), ['colorchannelmixer=rr=1.000:gg=1.150:bb=1.000']);
});

test('shadows and highlights are one curve with four control points', () => {
  assert.deepEqual(filtersFor({ shadows: 100, highlights: 100 }),
    ["curves=all='0/0 0.25/0.470 0.75/0.970 1/1'"]);
  assert.deepEqual(filtersFor({ shadows: -100, highlights: -100 }),
    ["curves=all='0/0 0.25/0.030 0.75/0.530 1/1'"]);
  // One slider moved leaves the other control point where it started.
  assert.deepEqual(filtersFor({ shadows: 100 }), ["curves=all='0/0 0.25/0.470 0.75/0.750 1/1'"]);
  assert.deepEqual(filtersFor({ highlights: -100 }), ["curves=all='0/0 0.25/0.250 0.75/0.530 1/1'"]);
});

test('the black and white points are one colorlevels, all three channels alike', () => {
  assert.deepEqual(filtersFor({ levels: { lo: 0.1, hi: 0.9 } }),
    ['colorlevels=rimin=0.1000:gimin=0.1000:bimin=0.1000:rimax=0.9000:gimax=0.9000:bimax=0.9000']);
});

test('everything at once comes out in the order a grade has to run in', () => {
  /*
   * Levels first, because contrast on its own pivots on mid grey and does
   * nothing for footage whose highlights never reach it. Then the curve, then
   * white balance, then the one eq that carries the rest.
   */
  assert.deepEqual(filtersFor({
    levels: { lo: 0.05, hi: 0.85 },
    shadows: 50, highlights: -25,
    temperature: 30, tint: -10,
    exposure: 20, contrast: 15, saturation: 40,
  }), [
    'colorlevels=rimin=0.0500:gimin=0.0500:bimin=0.0500:rimax=0.8500:gimax=0.8500:bimax=0.8500',
    "curves=all='0/0 0.25/0.360 0.75/0.695 1/1'",
    'colorchannelmixer=rr=1.066:gg=1.015:bb=0.934',
    'eq=gamma=1.150:brightness=0.016:contrast=1.067:saturation=1.320',
  ]);
});

// ---------- the automatic pass ----------

test('the automatic correction compiles from what was measured', () => {
  const built = engine.buildRender(job({ grade: 'auto' }), measured({ stats: FLAT }));
  assert.deepEqual(stages(built), [
    'colorlevels=rimin=0.0083:gimin=0.0083:bimin=0.0083:rimax=0.8502:gimax=0.8502:bimax=0.8502',
    'colorchannelmixer=rr=0.958:gg=1.000:bb=1.076',
    'eq=gamma=1.020:contrast=1.050:saturation=1.280',
    'format=yuv420p',
  ]);
});

test('the automatic correction with nothing measured is a gentle lift', () => {
  const built = engine.buildRender(job({ grade: 'auto' }), measured());
  assert.deepEqual(stages(built), ['eq=contrast=1.080:saturation=1.150', 'format=yuv420p']);
});

test('the automatic sliders compile to something a person could have set', () => {
  const cast = { sliders: { gently: { temperature: -18, tint: 0 } } };
  const built = engine.buildRender(job({ grade: plan.autoGrade(FLAT, { cast }) }), measured());
  assert.deepEqual(stages(built), [
    'colorlevels=rimin=0.0083:gimin=0.0083:bimin=0.0083:rimax=0.8502:gimax=0.8502:bimax=0.8502',
    "curves=all='0/0 0.25/0.248 0.75/0.757 1/1'",
    'colorchannelmixer=rr=0.960:gg=1.000:bb=1.040',
    'eq=gamma=1.045:brightness=0.005:contrast=1.036:saturation=1.224',
    'format=yuv420p',
  ]);
});

// ---------- the LUT, and where it sits ----------

test('the LUT runs before the grade, which is the whole of getting this right', () => {
  /*
   * A conversion LUT is built to be shown the footage as recorded. Show it
   * something already graded and the result is wrong in a way that looks
   * almost right, which is worse than obviously broken. The order is easy to
   * reverse and nothing complains when it is.
   */
  const built = engine.buildRender(
    job({ lut: '/luts/convert.cube', grade: { exposure: 40, saturation: 20 } }),
    measured()
  );
  assert.deepEqual(stages(built), [
    'lut3d=file=/luts/convert.cube',
    'eq=gamma=1.300:brightness=0.032:saturation=1.160',
    'format=yuv420p',
  ]);
  const s = stages(built);
  assert.ok(s.findIndex((x) => x.startsWith('lut3d')) < s.findIndex((x) => x.startsWith('eq')),
    'the LUT must come first');
});

test('the LUT runs before every stage of the grade, not just the first', () => {
  const s = stages(engine.buildRender(job({
    lut: '/luts/convert.cube',
    grade: { levels: { lo: 0.05, hi: 0.9 }, shadows: 20, temperature: 10, contrast: 10 },
  }), measured()));
  assert.equal(s[0], 'lut3d=file=/luts/convert.cube');
  for (const stage of s.slice(1)) {
    assert.ok(!stage.startsWith('lut3d'), 'only one LUT stage, and it is the first');
  }
});

test('the LUT also runs before the look', () => {
  const s = stages(engine.buildRender(job({ lut: '/luts/convert.cube', look: 'grain' }), measured()));
  assert.deepEqual(s, ['lut3d=file=/luts/convert.cube', 'noise=alls=8:allf=t', 'eq=contrast=1.030', 'format=yuv420p']);
});

test('a LUT path with spaces, colons and an apostrophe in it is escaped, not copied somewhere safe', () => {
  /*
   * lavfi parses a filter graph in two passes and both of them unescape, so a
   * character special to both needs escaping twice. The app this came from
   * dodged the whole thing by copying the .cube into a temp folder under a
   * name it knew was safe, which fails the moment the awkward name is the one
   * the app itself lives under. These are the escapes a sibling tool checked
   * against real ffmpeg.
   */
  const lut = "/tmp/Some Drive/LUTs: O'Brien's/con,vert.cube";
  const built = engine.buildRender(job({ lut }), measured());
  assert.equal(
    stages(built)[0],
    String.raw`lut3d=file=/tmp/Some Drive/LUTs\\: O\\\'Brien\\\'s/con\,vert.cube`
  );
  // A space is not special to either pass, so it stays a space. Anything that
  // escaped it would be escaping for the shell, which is not involved.
  assert.ok(stages(built)[0].includes('Some Drive'));
});

test('every character lavfi treats as special comes back escaped', () => {
  assert.equal(engine.escapeFilterValue('a;b'), String.raw`a\;b`);
  assert.equal(engine.escapeFilterValue('a[b]c'), String.raw`a\[b\]c`);
  assert.equal(engine.escapeFilterValue('a,b'), String.raw`a\,b`);
  assert.equal(engine.escapeFilterValue('a:b'), String.raw`a\\:b`);
  assert.equal(engine.escapeFilterValue("a'b"), String.raw`a\\\'b`);
  assert.equal(engine.escapeFilterValue('a\\b'), String.raw`a\\\\b`);
  assert.equal(engine.escapeFilterValue('plain path/name.cube'), 'plain path/name.cube');
});

test('the long form file= is used so an equals sign in the path is not read as an option', () => {
  assert.equal(stages(engine.buildRender(job({ lut: '/luts/a=b.cube' }), measured()))[0],
    'lut3d=file=/luts/a=b.cube');
});

// ---------- the looks ----------

test('the VHS look is the whole tape chain, in order', () => {
  assert.deepEqual(engine.buildLookFilters(plan.lookCoefficients('vhs')), [
    'rgbashift=rh=6:bh=-6:rv=2',
    'gblur=sigma=0.8',
    'noise=alls=18:allf=t+u',
    "geq=lum='lum(X,Y)*(1-0.110*mod(Y,3))':cb='cb(X,Y)':cr='cr(X,Y)'",
    'eq=contrast=1.100:saturation=1.200',
    'vignette=PI/4.5',
  ]);
});

test('the grain look is grain and a touch of contrast, and nothing else', () => {
  assert.deepEqual(engine.buildLookFilters(plan.lookCoefficients('grain')), [
    'noise=alls=8:allf=t',
    'eq=contrast=1.030',
  ]);
});

test('no look adds no stages', () => {
  for (const look of ['none', null, undefined, 'sepia']) {
    const built = engine.buildRender(job({ look }), measured());
    assert.equal(built.filter, 'format=yuv420p', String(look));
  }
});

test('the look goes on after the grade, not before it', () => {
  const s = stages(engine.buildRender(job({ grade: { contrast: 50 }, look: 'grain' }), measured()));
  assert.deepEqual(s, ['eq=contrast=1.225', 'noise=alls=8:allf=t', 'eq=contrast=1.030', 'format=yuv420p']);
});

test('the scanline expression leaves chroma alone', () => {
  // Multiplying the color planes as well would tint the lines rather than
  // darken them, which is a green cast crawling up the picture.
  const geq = engine.buildLookFilters(plan.lookCoefficients('vhs')).find((f) => f.startsWith('geq'));
  assert.ok(geq.includes("cb='cb(X,Y)'"));
  assert.ok(geq.includes("cr='cr(X,Y)'"));
});

// ---------- the two implementations, compared ----------

/*
 * The most valuable test in this repository.
 *
 * Color is the one place where the same transform has to exist twice, as an
 * ffmpeg filter chain for the export and as a shader for the preview. The two
 * cannot be merged, so the next best thing is to make a disagreement between
 * them fail a test rather than ship.
 *
 * WHAT THIS PROVES. Both paths were handed the same grade description out of
 * plan.js, and both came away with the same numbers: the same black and white
 * points, the same curve control points, the same three channel gains, the
 * same gamma, brightness, contrast and saturation. If somebody changes how a
 * slider responds in one place and not the other, or reorders the stages, or
 * lets one side round differently from the other, this fails.
 *
 * WHAT THIS DOES NOT PROVE. It is not a picture comparison, and nothing in
 * node can be. It does not prove that ffmpeg's eq and this shader's arithmetic
 * produce the same pixel from the same input, and there are places where they
 * knowingly do not: eq works on the luma plane in YUV and the shader works in
 * RGB, eq's saturation scales the chroma planes where the shader mixes towards
 * a luma grey, the export's soft focus blur has no shader equivalent, and the
 * grain will never land in the same place twice. Those are written down at the
 * top of preview.js. This test is the floor, not the ceiling: it catches the
 * whole class of failure where the two sides simply stopped describing the
 * same grade, which is the class that actually happens.
 */

// A spread chosen to reach every stage and every clamp, plus the ordinary
// middle of the range that most real grades sit in.
const AGREEMENT_CASES = [
  { name: 'nothing moved', grade: plan.DEFAULT_GRADE },
  { name: 'exposure up', grade: { exposure: 100 } },
  { name: 'exposure down', grade: { exposure: -100 } },
  { name: 'contrast up', grade: { contrast: 100 } },
  { name: 'contrast down', grade: { contrast: -100 } },
  { name: 'saturation up', grade: { saturation: 100 } },
  { name: 'saturation down', grade: { saturation: -100 } },
  { name: 'warm', grade: { temperature: 100 } },
  { name: 'cool', grade: { temperature: -100 } },
  { name: 'green', grade: { tint: 100 } },
  { name: 'magenta', grade: { tint: -100 } },
  { name: 'shadows lifted', grade: { shadows: 100 } },
  { name: 'shadows crushed', grade: { shadows: -100 } },
  { name: 'highlights up', grade: { highlights: 100 } },
  { name: 'highlights down', grade: { highlights: -100 } },
  { name: 'levels only', grade: { levels: { lo: 0.08, hi: 0.87 } } },
  { name: 'everything at once', grade: {
    levels: { lo: 0.05, hi: 0.85 }, exposure: 35, contrast: -20, saturation: 45,
    temperature: -30, tint: 15, shadows: 60, highlights: -45,
  } },
  { name: 'a quiet, ordinary grade', grade: { exposure: 8, contrast: 6, saturation: 10, temperature: -4 } },
  { name: 'the automatic sliders', grade: plan.autoGrade(FLAT) },
];

/** Pull the numbers back out of the filter strings the engine produced. */
function readBack(filters) {
  const out = { levels: null, curve: null, mix: null, eq: {} };
  for (const f of filters) {
    let m;
    if ((m = /^colorlevels=rimin=([\d.]+):gimin=([\d.]+):bimin=([\d.]+):rimax=([\d.]+):gimax=([\d.]+):bimax=([\d.]+)$/.exec(f))) {
      // All three channels have to carry the same numbers, or this is not a
      // levels stretch any more, it is a color cast.
      assert.equal(m[1], m[2]);
      assert.equal(m[1], m[3]);
      assert.equal(m[4], m[5]);
      assert.equal(m[4], m[6]);
      out.levels = { lo: Number(m[1]), hi: Number(m[4]) };
    } else if ((m = /^curves=all='0\/0 0\.25\/([\d.]+) 0\.75\/([\d.]+) 1\/1'$/.exec(f))) {
      out.curve = { p1: Number(m[1]), p3: Number(m[2]) };
    } else if ((m = /^colorchannelmixer=rr=([\d.]+):gg=([\d.]+):bb=([\d.]+)$/.exec(f))) {
      out.mix = { rr: Number(m[1]), gg: Number(m[2]), bb: Number(m[3]) };
    } else if (/^eq=/.test(f)) {
      for (const pair of f.slice(3).split(':')) {
        const [key, value] = pair.split('=');
        out.eq[key] = Number(value);
      }
    } else {
      assert.fail(`unrecognised grade filter: ${f}`);
    }
  }
  return out;
}

/** The shader's curve, evaluated in plain arithmetic. */
function curveAt(uniforms, x) {
  const i = x < uniforms.uCurveX[0] ? 0 : x < uniforms.uCurveX[1] ? 1 : 2;
  const [a, b, c, d] = uniforms.uCurveSeg[i];
  const t = x - (i === 0 ? 0 : uniforms.uCurveX[i - 1]);
  return a + b * t + c * t * t + d * t * t * t;
}

for (const { name, grade } of AGREEMENT_CASES) {
  test(`the export and the preview agree: ${name}`, () => {
    // One description, consumed twice. Neither side derives anything of its
    // own, which is why this comparison is worth making.
    const coefficients = plan.gradeCoefficients(grade);
    const ffmpeg = readBack(engine.buildGradeFilters(coefficients));
    const shader = preview.gradeUniforms(coefficients);

    // Black and white points. An absent stage in the chain has to be the pair
    // the shader reads as off, not a zero that would black the picture out.
    if (ffmpeg.levels) {
      assert.equal(shader.uLevels[0], ffmpeg.levels.lo, 'black point');
      assert.equal(shader.uLevels[1], ffmpeg.levels.hi, 'white point');
      assert.ok(shader.uLevels[1] > shader.uLevels[0], 'and the shader will act on it');
    } else {
      assert.ok(!(shader.uLevels[1] > shader.uLevels[0]), 'no levels stage means the shader skips it');
    }

    /*
     * The curve. ffmpeg is given four control points and fits its own natural
     * cubic spline through them; the shader is given the spline plan.js solved
     * from the same four points. So the assertable claim is that the shader's
     * curve passes exactly through the points ffmpeg was told about, and that
     * both ends are still pinned. That the two splines agree between the
     * points rests on both being natural cubics, which is a reading of
     * ffmpeg's method rather than something node can check.
     */
    assert.equal(shader.uHasCurve, !!ffmpeg.curve, 'both sides agree there is a curve');
    if (ffmpeg.curve) {
      assert.ok(Math.abs(curveAt(shader, 0.25) - ffmpeg.curve.p1) < 1e-12, 'quarter tone');
      assert.ok(Math.abs(curveAt(shader, 0.75) - ffmpeg.curve.p3) < 1e-12, 'three quarter tone');
      assert.ok(Math.abs(curveAt(shader, 0)) < 1e-12, 'black stays black');
      assert.ok(Math.abs(curveAt(shader, 1) - 1) < 1e-12, 'white stays white');
    } else {
      // The identity has to be a line through the middle, not a flat zero.
      for (const x of [0, 0.25, 0.5, 0.75, 1]) {
        assert.ok(Math.abs(curveAt(shader, x) - x) < 1e-12, `identity curve at ${x}`);
      }
    }

    // White balance.
    const mix = ffmpeg.mix || { rr: 1, gg: 1, bb: 1 };
    assert.deepEqual(sameRealm(shader.uMix), [mix.rr, mix.gg, mix.bb], 'channel gains');

    // Exposure, contrast, saturation. A parameter ffmpeg was not given is one
    // eq leaves at its own default, and the shader has to use that same
    // default rather than a zero.
    assert.equal(shader.uGamma, ffmpeg.eq.gamma === undefined ? 1 : ffmpeg.eq.gamma, 'gamma');
    assert.equal(shader.uBrightness, ffmpeg.eq.brightness === undefined ? 0 : ffmpeg.eq.brightness, 'brightness');
    assert.equal(shader.uContrast, ffmpeg.eq.contrast === undefined ? 1 : ffmpeg.eq.contrast, 'contrast');
    assert.equal(shader.uSaturation, ffmpeg.eq.saturation === undefined ? 1 : ffmpeg.eq.saturation, 'saturation');
  });
}

test('the export and the preview agree about the automatic correction too', () => {
  // The automatic pass is a second route into the same description, so it gets
  // the same treatment. It is also the route where the two implementations in
  // the app this came from were furthest apart, because the preview had no
  // automatic path at all.
  for (const stats of [FLAT, null, { ylow: 4, yavg: 128, yhigh: 250, uavg: 128, vavg: 128, satavg: 30 }]) {
    const coefficients = plan.autoCorrection(stats);
    const ffmpeg = readBack(engine.buildGradeFilters(coefficients));
    const shader = preview.gradeUniforms(coefficients);
    const mix = ffmpeg.mix || { rr: 1, gg: 1, bb: 1 };
    assert.deepEqual(sameRealm(shader.uMix), [mix.rr, mix.gg, mix.bb]);
    assert.equal(shader.uContrast, ffmpeg.eq.contrast === undefined ? 1 : ffmpeg.eq.contrast);
    assert.equal(shader.uSaturation, ffmpeg.eq.saturation === undefined ? 1 : ffmpeg.eq.saturation);
    assert.equal(shader.uGamma, ffmpeg.eq.gamma === undefined ? 1 : ffmpeg.eq.gamma);
    if (ffmpeg.levels) {
      assert.deepEqual(sameRealm(shader.uLevels), [ffmpeg.levels.lo, ffmpeg.levels.hi]);
    }
  }
});

test('the export and the preview agree about every look', () => {
  /*
   * These four numbers are the ones the two copies of the VHS look disagreed
   * about in the app this came from: contrast was 1.1 in the export and 1.06
   * in the preview, saturation 1.2 against 1.12, and the scanline was a
   * progressive darkening in one and one row in three in the other. Nobody
   * caught it, because nobody can hold a moving picture in memory that well.
   */
  for (const name of Object.keys(plan.LOOKS)) {
    const look = plan.lookCoefficients(name);
    const filters = engine.buildLookFilters(look);
    const u = preview.lookUniforms(look);

    if (!look) {
      assert.deepEqual(filters, [], `${name} adds nothing to the chain`);
      assert.equal(u.uLook, 0, `${name} is off in the shader too`);
      continue;
    }

    const find = (prefix) => filters.find((f) => f.startsWith(prefix)) || '';

    const noise = /alls=([\d.]+)/.exec(find('noise='));
    assert.ok(noise, `${name}: the export asks for noise`);
    assert.equal(Number(noise[1]), Math.round(u.uNoise * plan.NOISE_SCALE),
      `${name}: the shader swing and the ffmpeg strength are the same instruction`);

    const shift = /rh=(-?\d+)/.exec(find('rgbashift='));
    assert.equal(u.uChromaShift, shift ? Number(shift[1]) : 0, `${name}: chroma bleed`);

    const scan = /\(1-([\d.]+)\*mod\(Y,(\d+)\)\)/.exec(find('geq='));
    assert.deepEqual(sameRealm(u.uScanline), scan ? [Number(scan[2]), Number(scan[1])] : [0, 0],
      `${name}: scanline period and depth`);

    const eq = find('eq=');
    const param = (key) => {
      const m = new RegExp(`${key}=([\\d.]+)`).exec(eq);
      return m ? Number(m[1]) : 1;
    };
    assert.equal(u.uLookContrast, param('contrast'), `${name}: look contrast`);
    assert.equal(u.uLookSaturation, param('saturation'), `${name}: look saturation`);
    assert.equal(u.uVignette, filters.some((f) => f.startsWith('vignette=')), `${name}: vignette`);
  }
});

test('the shader is handed the numbers ffmpeg was handed, not longer ones', () => {
  /*
   * Rounding happens once, in plan.js, so that the filter string and the
   * uniform carry the same value. Round in the formatter instead and the
   * preview is quietly working from more precision than the export ever got,
   * which is a difference that grows with every stage.
   */
  const coefficients = plan.gradeCoefficients({
    exposure: 37, contrast: 13, saturation: 29, temperature: -17, tint: 9,
    levels: { lo: 1 / 3, hi: 2 / 3 },
  });
  const u = preview.gradeUniforms(coefficients);
  assert.equal(u.uGamma.toFixed(3), String(u.uGamma), 'gamma survives its own printing');
  assert.equal(u.uLevels[0].toFixed(4), String(u.uLevels[0]), 'and so does the black point');
  const filters = engine.buildGradeFilters(coefficients);
  const back = readBack(filters);
  assert.equal(back.levels.lo, u.uLevels[0]);
  assert.equal(back.eq.gamma, u.uGamma);
});

test('the preview and the engine take the same route out of a job', () => {
  // Both are given the job itself rather than a grade somebody unpacked, so
  // there is no second reading of what 'auto' means.
  const j = job({ grade: 'auto', look: 'vhs' });
  const m = measured({ stats: FLAT });
  const u = preview.jobUniforms(j, m);
  const back = readBack(engine.buildGradeFilters(engine.gradeFor(j, m)));
  assert.deepEqual(sameRealm(u.uLevels), [back.levels.lo, back.levels.hi]);
  assert.deepEqual(sameRealm(u.uMix), [back.mix.rr, back.mix.gg, back.mix.bb]);
  assert.equal(u.uLook, 1);
});

// ---------- reading a .cube ----------

test('a cube is read back exactly as written', () => {
  const cube = ['TITLE "test"', 'LUT_3D_SIZE 2', '', '# a comment'];
  for (let i = 0; i < 8; i++) cube.push(`${i / 8} ${(i + 1) / 8} ${(i + 2) / 8}`);
  const lut = preview.parseCube(cube.join('\n'));
  assert.equal(lut.size, 2);
  assert.equal(lut.data.length, 24);
  assert.ok(Math.abs(lut.data[3] - 1 / 8) < 1e-6);
});

test('a cube whose entries do not match the size it declared is refused outright', () => {
  // A partly read cube produces a picture that is wrong rather than an error,
  // which is the failure worth refusing.
  const short = ['LUT_3D_SIZE 2', '0 0 0', '1 1 1'].join('\n');
  assert.equal(preview.parseCube(short), null);
  assert.equal(preview.parseCube('0 0 0\n1 1 1'), null, 'and one with no size at all');
  assert.equal(preview.parseCube(''), null);
  assert.equal(preview.parseCube(null), null);
});

// ---------- the LUT library ----------

test('the LUT library lists cube files, in a stable order, and nothing else', () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'justcolor-test-'));
  const shipped = path.join(work, 'shipped');
  const mine = path.join(work, 'mine');
  fs.mkdirSync(shipped);
  fs.mkdirSync(mine);
  try {
    for (const f of ['Zebra.cube', 'apple.CUBE', 'notes.txt', 'thumbnail.png']) {
      fs.writeFileSync(path.join(mine, f), '');
    }
    fs.writeFileSync(path.join(shipped, 'convert.cube'), '');

    const list = engine.listLuts([{ dir: mine }, { dir: shipped, builtIn: true }]);
    assert.deepEqual(list.map((l) => l.name), ['apple', 'Zebra', 'convert'],
      'sorted within a folder, and the folders in the order they were given');
    assert.deepEqual(list.map((l) => l.builtIn), [false, false, true]);
    assert.equal(list[0].path, path.join(mine, 'apple.CUBE'), 'and the path is the real one on disk');
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});

test('a LUT folder that is not there yet is not an error, and is not created', () => {
  // Somebody who has never added a LUT has no folder, and being told so is not
  // useful. The version this came from created the folder as a side effect of
  // listing it, which is a surprising thing for a function called list to do.
  const missing = path.join(os.tmpdir(), `justcolor-not-here-${process.pid}`);
  assert.deepEqual(engine.listLuts([missing]), []);
  assert.equal(fs.existsSync(missing), false, 'and listing did not make it');
  assert.deepEqual(engine.listLuts(null), []);
  assert.deepEqual(engine.listLuts([null, undefined, '']), []);
});

test('a LUT that has gone missing since it was chosen leaves the preview ungraded', () => {
  // Rather than taking the window down. An unplugged drive is an ordinary
  // Tuesday, not an exception worth throwing.
  assert.equal(engine.readLut(path.join(os.tmpdir(), 'justcolor-no-such-file.cube')), null);
});

// ---------- reading and writing real files (needs ffmpeg, skips without it) ----------

const { execFileSync } = require('node:child_process');
const binaries = require('../src/kit/binaries.cjs');
let FFMPEG = null;
let FFPROBE = null;
try { FFMPEG = binaries.binary('ffmpeg', { root: path.join(__dirname, '..'), allowPath: true }); FFPROBE = binaries.binary('ffprobe', { root: path.join(__dirname, '..'), allowPath: true }); } catch (e) { /* none */ }
const real = { skip: FFMPEG ? false : 'no ffmpeg here' };

const media = fs.mkdtempSync(path.join(os.tmpdir(), 'justcolor-engine-'));
process.on('exit', () => fs.rmSync(media, { recursive: true, force: true }));
const ff = (...args) => execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
const mk = (name, ...args) => { ff(...args, path.join(media, name)); return path.join(media, name); };
const bins = () => ({ ffprobe: FFPROBE, ffmpeg: FFMPEG });

test('a clip mostly black before its picture is not fitted, because its moments disagree', real, async () => {
  // Black for six seconds of ten, then a picture. Five moments through it land
  // three in the black and two in the picture, so no one fit describes it.
  const file = mk('fade.mp4',
    '-f', 'lavfi', '-i', 'color=c=black:s=160x90:r=10:d=6',
    '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=10:d=4',
    '-filter_complex', '[0][1]concat=n=2:v=1[v]', '-map', '[v]', '-pix_fmt', 'yuv420p');
  const m = await engine.probe(bins(), file);
  assert.equal(m.stats.moments, 5);
  assert.equal(plan.measuredFlat(m.stats), true, `measured ${JSON.stringify(m.stats)}`);
  assert.deepEqual(plan.autoGrade(m.stats), plan.DEFAULT_GRADE);
});

test('a short fade in at the start does not decide the fit of the clip', real, async () => {
  // One second of black in ten: the first moment (a tenth in) may land in it,
  // the other four are the picture, and the fit is the picture's.
  const file = mk('shortfade.mp4',
    '-f', 'lavfi', '-i', 'color=c=black:s=160x90:r=10:d=1',
    '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=10:d=9',
    '-filter_complex', '[0][1]concat=n=2:v=1[v]', '-map', '[v]', '-pix_fmt', 'yuv420p');
  const m = await engine.probe(bins(), file);
  assert.equal(m.stats.moments, 5);
  assert.equal(plan.measuredFlat(m.stats), false, `measured ${JSON.stringify(m.stats)}`);
});

test('a file with no length in its header is sampled blind, or not fitted', real, async () => {
  // A matroska written to a pipe has no duration, as a streamed webm has none.
  const buf = execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=10:d=12',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-f', 'matroska', 'pipe:1'], { maxBuffer: 1 << 26 });
  const file = path.join(media, 'noduration.mkv');
  fs.writeFileSync(file, buf);
  const m = await engine.probe(bins(), file);
  if (m.duration > 0) return; // this ffprobe works the length out anyway
  assert.ok(m.stats.moments >= 2, `measured ${m.stats.moments} moments`);
  assert.equal(plan.measuredFlat(m.stats), false);
});

test('a video that is flat all the way through is left with every slider alone', real, async () => {
  const file = mk('allblack.mp4', '-f', 'lavfi', '-i', 'color=c=black:s=160x90:r=10:d=4', '-pix_fmt', 'yuv420p');
  const m = await engine.probe(bins(), file);
  assert.deepEqual(plan.autoGrade(m.stats), plan.DEFAULT_GRADE);
});

test('a one frame file under a video demuxer is a still picture, and an animated GIF or APNG is a video', real, async () => {
  const gif1 = mk('one.gif', '-f', 'lavfi', '-i', 'testsrc2=s=64x64:r=5', '-frames:v', '1');
  const apng1 = mk('one.apng', '-f', 'lavfi', '-i', 'testsrc2=s=64x64:r=5', '-frames:v', '1', '-f', 'apng');
  const one = mk('one.mp4', '-f', 'lavfi', '-i', 'testsrc2=s=64x64:r=1', '-frames:v', '1', '-pix_fmt', 'yuv420p');
  for (const f of [gif1, apng1, one]) {
    await assert.rejects(engine.probe(bins(), f), /still picture, not a video/, path.basename(f));
  }
  // More than one frame moves, so it is graded like any clip.
  const gif = mk('anim.gif', '-f', 'lavfi', '-i', 'testsrc2=s=64x64:r=5:d=2');
  const apng = mk('anim.apng', '-f', 'lavfi', '-i', 'testsrc2=s=64x64:r=5:d=2', '-f', 'apng');
  for (const f of [gif, apng]) {
    const m = await engine.probe(bins(), f);
    assert.equal(m.width, 64, path.basename(f)); // an APNG's header has no length, which is fine
  }
});

test('a photo ffprobe cannot decode is a still picture, and a sound file is a sound file', real, async () => {
  // The first bytes of a HEIC: an ftyp box with a still brand and nothing after
  // it, which ffprobe without a HEIC decoder reads as a video with no moov.
  const heic = path.join(media, 'photo.heic');
  fs.writeFileSync(heic, Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), Buffer.alloc(16)]));
  await assert.rejects(engine.probe(bins(), heic), /still picture, not a video/);
  await assert.rejects(engine.probe(bins(), heic), (e) => !/cut short/.test(e.message));
  const wav = mk('tone.wav', '-f', 'lavfi', '-i', 'sine=d=1');
  await assert.rejects(engine.probe(bins(), wav), /sound file, not a video/);
  let mp3 = null;
  try { mp3 = mk('tone.mp3', '-f', 'lavfi', '-i', 'sine=d=1', '-c:a', 'libmp3lame'); } catch (e) { /* no encoder here */ }
  if (mp3) {
    await assert.rejects(engine.probe(bins(), mp3), (e) => /sound file/.test(e.message) && !/no picture/.test(e.message));
  }
});

test('cover art on a sound file is not a video', real, async () => {
  const art = mk('art.png', '-f', 'lavfi', '-i', 'testsrc2=s=64x64:d=1', '-frames:v', '1');
  const song = mk('song.m4a', '-f', 'lavfi', '-i', 'sine=d=2', '-i', art,
    '-map', '0:a', '-map', '1:v', '-c:a', 'aac', '-c:v', 'mjpeg', '-disposition:v', 'attached_pic');
  await assert.rejects(engine.probe(bins(), song), /sound|no picture|cover art/i);
});

test('a phone clip that is stored sideways is described the way it is shown', real, async () => {
  const flat = mk('side0.mp4', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=10:d=1', '-pix_fmt', 'yuv420p');
  const turned = path.join(media, 'side90.mp4');
  ff('-display_rotation', '90', '-i', flat, '-c', 'copy', turned);
  const m = await engine.probe(bins(), turned);
  assert.deepEqual([m.width, m.height], [180, 320], 'width and height are the displayed ones');
  const plain = await engine.probe(bins(), flat);
  assert.deepEqual([plain.width, plain.height], [320, 180]);
});

test('a name that is not a video is explained in a sentence, not in ffmpeg words', real, async () => {
  const text = path.join(media, 'not-a-video.mp4');
  fs.writeFileSync(text, 'this is not a video at all');
  const empty = path.join(media, 'empty.mp4');
  fs.writeFileSync(empty, '');
  const good = mk('cut.mp4', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=10:d=3', '-pix_fmt', 'yuv420p');
  const cut = path.join(media, 'truncated.mp4');
  fs.writeFileSync(cut, fs.readFileSync(good).subarray(0, 600));
  const words = /invalid data|moov|ffmpeg|ffprobe|processing input|0x[0-9a-f]+/i;
  for (const [file, expect] of [[text, /not a video/], [empty, /is empty/], [cut, /cut short/]]) {
    await assert.rejects(engine.probe(bins(), file), (err) => {
      assert.match(err.message, expect, err.message);
      assert.doesNotMatch(err.message, words, err.message);
      return true;
    }, path.basename(file));
  }
});

const sound = { audio: 'copy' };
const clip = () => mk('clip.mp4',
  '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=10:d=3', '-f', 'lavfi', '-i', 'sine=d=3',
  '-c:v', 'libx264', '-c:a', 'aac', '-pix_fmt', 'yuv420p', '-shortest');

test('the container is the one the name says, and a name that says none is refused', real, async () => {
  const src = clip();
  const m = await engine.probe(bins(), src);
  const j = { video: src, lut: null, grade: null, look: 'none', output: { format: 'mp4' } };

  const noExt = path.join(media, 'noext');
  await assert.rejects(engine.render(FFMPEG, j, m, { out: noExt, ffprobe: FFPROBE }), /has to end in/);
  assert.equal(fs.existsSync(noExt), false);

  const odd = path.join(media, 'wrong.txt');
  await assert.rejects(engine.render(FFMPEG, j, m, { out: odd, ffprobe: FFPROBE }), /has to end in/);

  // MKV named, MP4 chosen: the file is a real MKV and the result says so.
  const mkv = path.join(media, 'named.mkv');
  const r = await engine.render(FFMPEG, j, m, { out: mkv, ffprobe: FFPROBE });
  assert.equal(r.format, 'mkv');
  const kind = JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', mkv])).format.format_name;
  assert.match(kind, /matroska/);
});

test('a result that came out short is not called done', real, async () => {
  const src = clip();
  const m = await engine.probe(bins(), src);
  const j = { video: src, lut: null, grade: null, look: 'none', output: { format: 'mp4' } };
  // The header promised ten times what the file holds, as a cut-off download does.
  const out = path.join(media, 'short.mp4');
  await assert.rejects(
    engine.render(FFMPEG, j, { ...m, duration: m.duration * 10 }, { out, ffprobe: FFPROBE }),
    /shorter|cut short/);
  assert.equal(fs.existsSync(out), false, 'nothing is left under the final name');
  assert.deepEqual(fs.readdirSync(media).filter((f) => f.includes('.part')), [], 'and no part file');
});

test('a stop that lands after ffmpeg has finished is honoured, and nothing is saved', real, async () => {
  const src = clip();
  const m = await engine.probe(bins(), src);
  const j = { video: src, lut: null, grade: null, look: 'none', output: { format: 'mp4' } };
  const out = path.join(media, 'stopped-late.mp4');
  // The stop arrives just after the child closes, when there is nothing to kill.
  const ctl = engine.control();
  let child = null;
  Object.defineProperty(ctl, 'child', {
    get() { return child; },
    set(c) { if (child && !c) setImmediate(() => { ctl.cancelled = true; }); child = c; },
  });
  await assert.rejects(engine.render(FFMPEG, j, m, { out, ffprobe: FFPROBE, ctl }), (e) => e.cancelled === true);
  assert.equal(fs.existsSync(out), false, 'nothing is saved');
  assert.deepEqual(fs.readdirSync(media).filter((f) => f.includes('stopped-late') || f.includes('.part')), [], 'and no part file');
});

test('with no length to compare, the frames are compared, or the check is skipped and says so', real, async () => {
  const src = clip();
  const m = await engine.probe(bins(), src);
  assert.ok(m.frames > 0, 'the probe reports how many frames the original holds');
  const j = { video: src, lut: null, grade: null, look: 'none', output: { format: 'mp4' } };
  const out = path.join(media, 'nolength-short.mp4');
  await assert.rejects(
    engine.render(FFMPEG, j, { ...m, duration: 0, frames: m.frames * 10 }, { out, ffprobe: FFPROBE }),
    /frames/);
  assert.equal(fs.existsSync(out), false);
  const out2 = path.join(media, 'nolength-ok.mp4');
  const ok = await engine.render(FFMPEG, j, { ...m, duration: 0, frames: m.frames }, { out: out2, ffprobe: FFPROBE });
  assert.equal(ok.note, undefined);
  const out3 = path.join(media, 'nolength-unknown.mp4');
  const unknown = await engine.render(FFMPEG, j, { ...m, duration: 0, frames: 0 }, { out: out3, ffprobe: FFPROBE });
  assert.match(unknown.note, /could not be checked/);
});

test('a good render says what it wrote', real, async () => {
  const src = clip();
  const m = await engine.probe(bins(), src);
  const j = { video: src, lut: null, grade: null, look: 'none', output: { format: 'mp4' } };
  const out = path.join(media, 'fine.mp4');
  const r = await engine.render(FFMPEG, j, m, { out, ffprobe: FFPROBE });
  assert.equal(r.path, out);
  assert.equal(r.format, 'mp4');
  assert.equal(r.soundReencoded, false);
});

/*
 * A stand-in ffmpeg that fails the way it is told to and counts its runs, so
 * the sound retry can be pinned without a codec this machine may not have.
 */
function fakeFfmpeg(name, stderrText) {
  const counter = path.join(media, `${name}.count`);
  const file = path.join(media, name);
  fs.writeFileSync(counter, '');
  fs.writeFileSync(file, `#!/usr/bin/env node
const fs = require('fs');
fs.appendFileSync(${JSON.stringify(counter)}, 'x');
process.stderr.write(${JSON.stringify(stderrText)} + '\\n');
process.exit(1);
`);
  fs.chmodSync(file, 0o755);
  return { file, runs: () => fs.readFileSync(counter, 'utf8').length };
}

test('the sound is re-encoded only when the container cannot hold it', { skip: process.platform === 'win32' }, async () => {
  const j = { video: '/x/a.mp4', lut: null, grade: null, look: 'none', output: { format: 'mp4' } };
  const m = measured();
  const disk = fakeFfmpeg('fake-disk', 'av_interleaved_write_frame(): No space left on device');
  await assert.rejects(engine.render(disk.file, j, m, { out: path.join(media, 'd.mp4') }), /No space/);
  assert.equal(disk.runs(), 1, 'a full disk is not a reason to encode twice');

  const codec = fakeFfmpeg('fake-codec',
    'Could not find tag for codec pcm_s16le in stream #1, codec not currently supported in container');
  await assert.rejects(engine.render(codec.file, j, m, { out: path.join(media, 'c.mp4') }), /codec/);
  assert.equal(codec.runs(), 2, 'a sound the container refuses gets the one AAC retry');
});

test('ffmpeg\'s words about sound are told apart from every other failure', () => {
  assert.equal(engine.soundRefused({ stderr: 'Could not find tag for codec pcm_s16le in stream #1, codec not currently supported in container' }), true);
  assert.equal(engine.soundRefused({ stderr: 'Tag 0x6c70 incompatible with output codec id \'86017\'' }), true);
  assert.equal(engine.soundRefused({ stderr: '[mov @ 0x1] flac only supported in MP4.' }), true);
  assert.equal(engine.soundRefused({ stderr: 'truehd in MP4 support is experimental, add \'-strict -2\'' }), true);
  assert.equal(engine.soundRefused({ stderr: 'No wav codec tag found for codec pcm_bluray' }), true);
  assert.equal(engine.soundRefused({ stderr: 'fatal error, input packet contains no samples' }), true);
  assert.equal(engine.soundRefused({ stderr: 'No space left on device' }), false);
  assert.equal(engine.soundRefused({ stderr: 'Error initializing filters: Invalid argument' }), false);
  assert.equal(engine.soundRefused({}), false);
});

test('a cancel stops the measuring at once, and a measure asked for after it never starts', real, async () => {
  // Long and large enough that measuring it takes longer than the wait below.
  const src = path.join(media, 'long-measure.mp4');
  require('node:child_process').execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=30',
    '-t', '60', '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '600', '-pix_fmt', 'yuv420p', src]);
  const ctl = engine.control();
  const started = Date.now();
  const measuring = engine.probe(bins(), src, { ctl, cast: true });
  setTimeout(() => ctl.cancel(), 150);
  await assert.rejects(measuring, (err) => err.cancelled === true);
  assert.ok(Date.now() - started < 1500, `measuring went on for ${Date.now() - started} ms after the cancel`);
  assert.equal(ctl.child, null);
  await assert.rejects(engine.probe(bins(), src, { ctl }), (err) => err.cancelled === true);
  // Without a handle nothing changes: the clip measures in full.
  const m = await engine.probe(bins(), src, { cast: true });
  assert.ok(m.stats && m.stats.ylow != null);
});

test('a clock that does not start at zero, or subtitles past the picture, is not a video cut short', real, async () => {
  const base = mk('base.mp4', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=10:d=3', '-f', 'lavfi', '-i', 'sine=d=3',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest');
  const srt = path.join(media, 's.srt');
  fs.writeFileSync(srt, '1\n00:00:01,000 --> 00:00:20,000\nhi\n');
  const sources = [
    mk('clock10.mkv', '-i', base, '-c', 'copy', '-output_ts_offset', '10'),
    mk('subs.mkv', '-i', base, '-i', srt, '-c', 'copy', '-c:s', 'srt'),
  ];
  for (const src of sources) {
    const m = await engine.probe(bins(), src);
    assert.ok(Math.abs(m.duration - 3) < 0.2, `${path.basename(src)} is 3 seconds, not ${m.duration}`);
    for (const format of ['mp4', 'mkv']) {
      const out = `${src}.graded.${format}`;
      const j = { video: src, lut: null, grade: null, look: 'none', output: { format } };
      await engine.render(FFMPEG, j, m, { out, ffprobe: FFPROBE });
      assert.ok(fs.existsSync(out));
    }
  }
});

test('HDR is made ordinary video before anything looks at it, unless a LUT does the converting', real, async () => {
  const lut = path.join(media, 'same.cube');
  fs.writeFileSync(lut, 'LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n');
  for (const [name, transfer] of [['hlg', 'arib-std-b67'], ['pq', 'smpte2084']]) {
    const src = mk(`${name}.mp4`, '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=10:d=3', '-vf',
      `format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=${transfer}:colorspace=bt2020nc:range=tv`,
      '-c:v', 'libx264', '-preset', 'ultrafast');
    const j = { video: src, lut: null, grade: null, look: 'none', output: { format: 'mp4' } };
    const m = await engine.probe(bins(), src);
    assert.ok(engine.buildRender(j, m).filter.startsWith(`zscale=tin=${transfer}`), engine.buildRender(j, m).filter);
    const out = path.join(media, `${name}-graded.mp4`);
    await engine.render(FFMPEG, j, m, { out, ffprobe: FFPROBE });
    const tags = execFileSync(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=color_transfer,color_primaries', '-of', 'csv=p=0', out], { encoding: 'utf8' });
    assert.equal(tags.trim(), 'bt709,bt709');
    // What was measured is the converted picture, not the HDR one.
    assert.notEqual(m.stats.yavg, (await engine.probeStats(FFMPEG, src, 1.5)).yavg);
    assert.ok(plan.validate(j, m).some((p) => p.level === 'warning' && /converted to ordinary video/.test(p.message)));

    const through = await engine.probe(bins(), src, { lut });
    assert.ok(engine.buildRender({ ...j, lut }, through).filter.startsWith('lut3d='), 'the LUT is the conversion');
    assert.ok(engine.buildRender({ ...j, lut }, m).filter.startsWith('lut3d='));
    assert.ok(!plan.validate({ ...j, lut }, through).some((p) => /HDR/.test(p.message)));
  }
  assert.ok(plan.validate({ video: '/v/a.mp4' }, { hdrKept: true }).some((p) => /cannot convert it/.test(p.message)));
});

test('black bars are not measured as part of the picture', real, async () => {
  // A dim-to-middling picture with no black of its own, then the same one between bars.
  const plain = ['-f', 'lavfi', '-i', 'testsrc2=s=240x180:r=10:d=2,lutyuv=y=val*0.4+70'];
  const bare = await engine.probe(bins(), mk('bare.mp4', ...plain, '-pix_fmt', 'yuv420p'), { cast: true });
  for (const [name, pad] of [['pillar', 'pad=320:180:40:0'], ['letter', 'pad=240:240:0:30']]) {
    const m = await engine.probe(bins(), mk(`${name}.mp4`, ...plain, '-vf', pad, '-pix_fmt', 'yuv420p'), { cast: true });
    // Three levels of room: another build of ffmpeg scales the edge beside a bar a little differently.
    for (const k of ['ylow', 'yavg', 'yhigh', 'ymin', 'ymax']) assert.ok(Math.abs(m.stats[k] - bare.stats[k]) <= 3, `${name} ${k}: ${m.stats[k]} against ${bare.stats[k]}`);
    const [a, b] = [plan.autoGrade(m.stats), plan.autoGrade(bare.stats)];
    assert.ok(Math.abs(a.exposure - b.exposure) <= 1, `${name}: exposure ${a.exposure} against ${b.exposure}`);
  }
});

// The old ffmpeg is stood in for: it refuses -fps_mode, writes down what it was
// asked and hands over the source as its result.
test('an old ffmpeg adds the timecode track in a second pass that only copies', { skip: !FFMPEG || process.platform === 'win32' }, async () => {
  const bare = mk('tc-bare.mp4', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=25', '-t', '1', '-pix_fmt', 'yuv420p');
  const file = mk('tc.mov', '-i', bare, '-c', 'copy', '-timecode', '10:00:00:00');
  const measurements = await engine.probe(bins(), file);
  assert.equal(measurements.timecode, '10:00:00:00');
  const dir = fs.mkdtempSync(path.join(media, 'old-'));
  const log = path.join(media, 'asked.txt');
  const old = path.join(media, 'old-ffmpeg');
  fs.writeFileSync(old, `#!/bin/sh\ncase "$*" in *-fps_mode*) echo "Unrecognized option 'fps_mode'." >&2; exit 1;; esac\necho "$*" >> '${log}'\nfor out; do :; done\ncp '${file}' "$out"\n`, { mode: 0o755 });
  await engine.render(old, { video: file, grade: null, look: 'none' }, measurements, { out: path.join(dir, 'out.mov'), ffprobe: FFPROBE });
  const asked = fs.readFileSync(log, 'utf8').trim().split('\n');
  assert.equal(asked.length, 2, asked.join('\n'));
  assert.match(asked[0], /-vsync 0 .*-write_tmcd 0 /);
  assert.match(asked[1], /-map 0 -c copy -timecode 10:00:00:00 /);
  assert.deepEqual(fs.readdirSync(dir), ['out.mov']);
});
