'use strict';

/*
 * Tests for the decision layer.
 *
 *   node test/plan.test.cjs
 *
 * Everything in plan.js is pure, so this needs no ffmpeg, no graphics card and
 * no files. It runs in milliseconds on a machine with none of them.
 *
 * What is worth testing here is the response of every control at the ends of
 * its travel, because that is where a grade stops being a grade: a gain that
 * reaches zero is a black picture, a curve control point that reaches the end
 * of the range is a flat spot, and neither of those throws.
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');

const plan = require('../src/plan.js');

/** A grade with one slider moved and the rest left alone. */
const only = (over) => ({ ...plan.DEFAULT_GRADE, ...over });

// ---------- nothing asked for ----------

test('a grade with nothing moved asks for nothing at all', () => {
  const c = plan.gradeCoefficients(plan.DEFAULT_GRADE);
  assert.deepEqual(c, { levels: null, curve: null, mix: null, eq: null });
  assert.equal(plan.isIdentityGrade(c), true);
});

test('no grade at all is the same as a grade with nothing moved', () => {
  for (const nothing of [null, undefined, {}]) {
    assert.deepEqual(plan.gradeCoefficients(nothing), plan.gradeCoefficients(plan.DEFAULT_GRADE));
  }
});

test('a slider barely off zero is still nothing, so the stage is left out', () => {
  // A filter that does nothing still costs a pass over every pixel, and a
  // rounding difference on a slider is not an instruction.
  const c = plan.gradeCoefficients(only({ exposure: 0.5, contrast: 0.5, saturation: 0.5 }));
  assert.equal(c.eq, null);
});

// ---------- every slider, at both ends ----------

test('exposure runs from a quarter gamma to nearly double', () => {
  assert.deepEqual(plan.gradeCoefficients(only({ exposure: 100 })).eq,
    { gamma: 1.75, brightness: 0.08, contrast: null, saturation: null });
  assert.deepEqual(plan.gradeCoefficients(only({ exposure: -100 })).eq,
    { gamma: 0.25, brightness: -0.08, contrast: null, saturation: null });
});

test('contrast runs either side of one', () => {
  assert.equal(plan.gradeCoefficients(only({ contrast: 100 })).eq.contrast, 1.45);
  assert.equal(plan.gradeCoefficients(only({ contrast: -100 })).eq.contrast, 0.55);
});

test('saturation never reaches zero, so full down is still not black and white', () => {
  assert.equal(plan.gradeCoefficients(only({ saturation: 100 })).eq.saturation, 1.8);
  assert.equal(plan.gradeCoefficients(only({ saturation: -100 })).eq.saturation, 0.2);
});

test('temperature moves red against blue and leaves green alone', () => {
  assert.deepEqual(plan.gradeCoefficients(only({ temperature: 100 })).mix,
    { rr: 1.22, gg: 1, bb: 0.78 });
  assert.deepEqual(plan.gradeCoefficients(only({ temperature: -100 })).mix,
    { rr: 0.78, gg: 1, bb: 1.22 });
});

test('tint moves green alone, and less far, because green is most of the luma', () => {
  assert.deepEqual(plan.gradeCoefficients(only({ tint: 100 })).mix, { rr: 1, gg: 0.85, bb: 1 });
  assert.deepEqual(plan.gradeCoefficients(only({ tint: -100 })).mix, { rr: 1, gg: 1.15, bb: 1 });
});

test('shadows move the quarter tone and highlights the three quarter tone', () => {
  const up = plan.gradeCoefficients(only({ shadows: 100, highlights: 100 })).curve;
  assert.equal(up.p1, 0.47);
  assert.equal(up.p3, 0.97);

  const down = plan.gradeCoefficients(only({ shadows: -100, highlights: -100 })).curve;
  assert.equal(down.p1, 0.03);
  assert.equal(down.p3, 0.53);
});

test('a curve control point never reaches the end of the range', () => {
  // A point at 0 or 1 makes the spline flat there, which is a block of solid
  // black or solid white rather than a grade. The clamps exist for that.
  for (const v of [-100, -80, -50, 0, 50, 80, 100]) {
    const { p1, p3 } = plan.curvePoints(v, v);
    assert.ok(p1 > 0 && p1 < 1, `shadows ${v} gave ${p1}`);
    assert.ok(p3 > 0 && p3 < 1, `highlights ${v} gave ${p3}`);
  }
});

test('one slider moved leaves every other stage alone', () => {
  for (const name of plan.SLIDERS) {
    const c = plan.gradeCoefficients(only({ [name]: 100 }));
    const stages = [c.levels && 'levels', c.curve && 'curve', c.mix && 'mix', c.eq && 'eq'].filter(Boolean);
    assert.equal(stages.length, 1, `${name} touched ${stages.join(' and ')}`);
  }
});

test('a slider past the end of its travel is clamped, not obeyed', () => {
  assert.deepEqual(plan.gradeCoefficients(only({ exposure: 5000 })).eq,
    plan.gradeCoefficients(only({ exposure: 100 })).eq);
  assert.deepEqual(plan.gradeCoefficients(only({ temperature: -5000 })).mix,
    plan.gradeCoefficients(only({ temperature: -100 })).mix);
});

test('a slider that is not a number is a slider at zero', () => {
  for (const junk of ['loud', null, undefined, NaN, {}]) {
    assert.equal(plan.gradeCoefficients(only({ contrast: junk })).eq, null, `${String(junk)}`);
  }
});

// ---------- black and white points ----------

test('the black and white points come through as measured', () => {
  const c = plan.gradeCoefficients(only({ levels: { lo: 0.1, hi: 0.9 } }));
  assert.deepEqual(c.levels, { lo: 0.1, hi: 0.9 });
});

test('a white point at or below the black point is no levels stage at all', () => {
  for (const levels of [{ lo: 0.5, hi: 0.5 }, { lo: 0.9, hi: 0.2 }, { lo: 0, hi: 0 }]) {
    assert.equal(plan.gradeCoefficients(only({ levels })).levels, null, JSON.stringify(levels));
  }
});

test('points that would collapse the picture are opened out instead', () => {
  // Everything between them is stretched across the whole range, so a pair a
  // hair apart turns every midtone into either black or white.
  const c = plan.gradeCoefficients(only({ levels: { lo: 0.5, hi: 0.51 } }));
  assert.ok(c.levels.hi - c.levels.lo >= 0.05, JSON.stringify(c.levels));
});

test('points outside the picture are pulled back to its edges', () => {
  const c = plan.gradeCoefficients(only({ levels: { lo: -2, hi: 40 } }));
  assert.deepEqual(c.levels, { lo: 0, hi: 1 });
});

// ---------- the curve ----------

test('the spline passes exactly through the points it was built from', () => {
  // The whole reason the spline is solved here rather than approximated is so
  // that the preview draws the curve ffmpeg was asked for. If it misses the
  // control points it is not that curve.
  const c = plan.gradeCoefficients(only({ shadows: 60, highlights: -40 })).curve;
  const at = (x) => {
    const i = x < c.xs[1] ? 0 : x < c.xs[2] ? 1 : 2;
    const s = c.segments[i];
    const t = x - c.xs[i];
    return s.a + s.b * t + s.c * t * t + s.d * t * t * t;
  };
  assert.ok(Math.abs(at(0) - 0) < 1e-12, 'black stays black');
  assert.ok(Math.abs(at(0.25) - c.p1) < 1e-12);
  assert.ok(Math.abs(at(0.75) - c.p3) < 1e-12);
  assert.ok(Math.abs(at(1) - 1) < 1e-12, 'white stays white');
});

test('the spline is smooth where two segments meet', () => {
  // Natural cubic, so the slope matches across a knot. A kink there is what a
  // straight line approximation looks like, and it shows up as a band in a
  // gradient.
  const c = plan.gradeCoefficients(only({ shadows: 80, highlights: 30 })).curve;
  const slope = (i, t) => c.segments[i].b + 2 * c.segments[i].c * t + 3 * c.segments[i].d * t * t;
  assert.ok(Math.abs(slope(0, 0.25) - slope(1, 0)) < 1e-9);
  assert.ok(Math.abs(slope(1, 0.5) - slope(2, 0)) < 1e-9);
});

test('a straight line through evenly spaced points stays a straight line', () => {
  const segments = plan.splineSegments([0, 0.25, 0.75, 1], [0, 0.25, 0.75, 1]);
  for (const s of segments) {
    assert.ok(Math.abs(s.b - 1) < 1e-12, 'slope of one');
    assert.ok(Math.abs(s.c) < 1e-12);
    assert.ok(Math.abs(s.d) < 1e-12);
  }
});

// ---------- measuring the footage ----------

// Flat, dark, slightly warm footage: a crushed range, a red lean and almost no
// color in it. That is what log footage looks like before it is converted.
const FLAT = { ylow: 20, yavg: 90, yhigh: 200, uavg: 120, vavg: 136, satavg: 8 };

test('the automatic correction opens the range, corrects the cast and adds color', () => {
  const c = plan.autoCorrection(FLAT);
  assert.deepEqual(c.levels, { lo: 0.0083, hi: 0.8502 });
  // V above neutral is a red lean, so red comes down; U below neutral is short
  // of blue, so blue goes up.
  assert.ok(c.mix.rr < 1, `red should come down, got ${c.mix.rr}`);
  assert.ok(c.mix.bb > 1, `blue should go up, got ${c.mix.bb}`);
  assert.equal(c.mix.gg, 1);
  assert.equal(c.eq.saturation, 1.28, 'flat footage gets the bigger lift');
  assert.equal(c.eq.contrast, 1.05);
  assert.equal(c.eq.gamma, 1.02);
  assert.equal(c.curve, null, 'the range stretch does this job, not a curve');
});

test('footage that already has color in it gets the smaller lift', () => {
  assert.equal(plan.autoCorrection({ ...FLAT, satavg: 30 }).eq.saturation, 1.12);
});

test('footage already using the full range is not stretched', () => {
  const c = plan.autoCorrection({ ylow: 4, yavg: 128, yhigh: 250, uavg: 128, vavg: 128, satavg: 30 });
  assert.equal(c.levels, null);
  assert.equal(c.mix, null, 'and a neutral picture is not white balanced either');
});

test('the cast is corrected against the stretch rather than before it', () => {
  /*
   * The stretch multiplies a cast by exactly the factor it multiplies contrast
   * by, so the same cast measured on more crushed footage needs a bigger
   * correction. Correcting against the raw measurement leaves it half fixed.
   */
  const crushed = plan.autoCorrection({ ylow: 60, yavg: 100, yhigh: 150, uavg: 128, vavg: 140, satavg: 20 });
  const open = plan.autoCorrection({ ylow: 5, yavg: 100, yhigh: 250, uavg: 128, vavg: 140, satavg: 20 });
  assert.ok(crushed.mix.rr < open.mix.rr,
    `crushed ${crushed.mix.rr} should be corrected harder than open ${open.mix.rr}`);
});

test('a clip that already spans video black to white is not stretched, so nothing is clipped', () => {
  // The bug this pins: codes divided by 255 put video black (16) at 0.063, so a
  // correctly exposed clip had its black point raised and its shadows crushed.
  const full = { ymin: 16, ylow: 30, yavg: 120, yhigh: 220, ymax: 235, uavg: 128, vavg: 128, satavg: 30 };
  assert.equal(plan.autoCorrection(full).levels, null);
});

test('the stretch goes to the darkest and brightest values, not the 10th and 90th percentiles', () => {
  // The percentiles sit well inside the range; stretching to them clipped a
  // tenth of the picture at each end. With the real ends measured, those win.
  const c = plan.autoCorrection({ ymin: 40, ylow: 60, yavg: 120, yhigh: 180, ymax: 200, uavg: 128, vavg: 128, satavg: 30 });
  assert.ok(c.levels.lo <= (40 - 16) / 219, `black point ${c.levels.lo} is above the darkest value`);
  assert.ok(c.levels.hi >= (200 - 16) / 219, `white point ${c.levels.hi} is below the brightest value`);
  assert.deepEqual(plan.autoGrade({ ymin: 40, ylow: 60, yavg: 120, yhigh: 180, ymax: 200, uavg: 128, vavg: 128, satavg: 30 }).levels, c.levels);
});

test('with nothing measured the automatic correction is still something', () => {
  for (const nothing of [null, undefined, {}, { yavg: 100 }]) {
    const c = plan.autoCorrection(nothing);
    assert.deepEqual(c.eq, { gamma: null, brightness: null, contrast: 1.08, saturation: 1.15 });
    assert.equal(c.levels, null);
  }
});

test('the automatic grade puts the correction onto the sliders instead', () => {
  const g = plan.autoGrade(FLAT, { cast: { sliders: { gently: { temperature: -18, tint: 0 } } } });
  assert.deepEqual(g, {
    exposure: 6,
    contrast: 8,
    temperature: -18,
    tint: 0,
    saturation: 28,
    highlights: 3,
    shadows: -1,
    levels: { lo: 0.0083, hi: 0.8502 },
  });
  // And every one of them is a position a person could have set by hand.
  for (const name of plan.SLIDERS) {
    assert.ok(g[name] >= plan.SLIDER_MIN && g[name] <= plan.SLIDER_MAX, `${name} is ${g[name]}`);
  }
});

test('a flat measurement (a fade, a title card, a lens cap) leaves every slider alone', () => {
  // One unrepresentative frame set must not become a grade for the whole video:
  // no levels from a range a few codes wide, no exposure pushed to the end of
  // its travel, and no warning about points the person never set.
  const flat = (y) => ({ ymin: y, ylow: y, yavg: y, yhigh: y, ymax: y, uavg: 128, vavg: 128, satavg: 0 });
  for (const y of [16, 128, 235]) {
    const g = plan.autoGrade(flat(y));
    assert.deepEqual(g, plan.DEFAULT_GRADE, `a flat frame at ${y}`);
    const warnings = plan.validate({ video: '/a.mp4', grade: g, look: 'none' }, { width: 640, height: 360, duration: 10, fps: 30, stats: flat(y) })
      .filter((p) => /black and white points/.test(p.message));
    assert.deepEqual(warnings, [], `no warning about points nobody set (${y})`);
  }
  assert.equal(plan.measuredFlat(flat(16)), true);
  assert.equal(plan.measuredFlat({ ymin: 20, ylow: 30, yavg: 90, yhigh: 200, ymax: 220 }), false);
});

// ---- the fit refuses what it should not stretch (red-team follow-up) ----

const NORMAL = { ymin: 20, ylow: 40, yavg: 110, yhigh: 190, ymax: 220, uavg: 128, vavg: 128, satavg: 30 };
const NOISY_BLACK = { ymin: 16, ylow: 17, yavg: 18, yhigh: 22, ymax: 30, uavg: 128, vavg: 128, satavg: 2 };
const HALF_FADE = { ymin: 16, ylow: 20, yavg: 40, yhigh: 70, ymax: 90, uavg: 128, vavg: 128, satavg: 10 };

test('noisy camera black (luma 16 to 30) is not stretched, by either automatic answer', () => {
  assert.equal(plan.measuredFlat(NOISY_BLACK), true);
  assert.equal(plan.fitRefusal(NOISY_BLACK), 'narrow');
  assert.deepEqual(plan.autoGrade(NOISY_BLACK), plan.DEFAULT_GRADE);
  const c = plan.autoCorrection(NOISY_BLACK);
  assert.equal(c.levels, null);
  assert.equal(c.mix, null);
  assert.match(plan.fitNote(NOISY_BLACK), /left as they were/);
  assert.doesNotMatch(plan.fitNote(NOISY_BLACK), /^Fitted/);
});

test('a half faded first moment does not decide the fit: the median of the moments does', () => {
  // Alone, the fade would stretch 2.9 times over the whole video.
  const alone = plan.autoGrade(HALF_FADE);
  assert.ok(alone.levels && alone.levels.hi < 0.4, 'the fade on its own would be stretched hard');
  const moments = [HALF_FADE, NORMAL, NORMAL, NORMAL, NORMAL];
  const fit = plan.combineMoments(moments);
  assert.equal(fit.moments, 5);
  assert.equal(plan.fitRefusal(fit), null);
  assert.deepEqual(plan.autoGrade(fit), plan.autoGrade(NORMAL));
  assert.match(plan.fitNote(fit), /^Fitted to the middle of 5 moments/);
});

test('moments that disagree widely are not fitted to', () => {
  const black = { ...NOISY_BLACK, yavg: 16, ymax: 16, yhigh: 16 };
  const fit = plan.combineMoments([black, black, NORMAL, NORMAL, NORMAL]);
  assert.equal(plan.fitRefusal(plan.combineMoments([black, NORMAL])), 'disagree');
  assert.equal(plan.fitRefusal(plan.combineMoments([black, black, black, NORMAL, NORMAL])), 'disagree');
  assert.deepEqual(plan.autoGrade(plan.combineMoments([black, NORMAL])), plan.DEFAULT_GRADE);
  assert.match(plan.fitNote(plan.combineMoments([black, NORMAL])), /measure very differently/);
  assert.ok(fit.moments === 5);
});

test('full range footage is left alone, and a normal clip is still fitted', () => {
  const full = { ymin: 0, ylow: 10, yavg: 128, yhigh: 245, ymax: 255, uavg: 128, vavg: 128, satavg: 30 };
  assert.equal(plan.autoGrade(full).levels, null);
  assert.equal(plan.autoCorrection(full).levels, null);
  assert.equal(plan.fitRefusal(full), null);
  const g = plan.autoGrade(NORMAL);
  assert.ok(g.levels, 'a clip with room to stretch gets levels');
  assert.equal(plan.fitRefusal(plan.combineMoments([NORMAL, NORMAL, NORMAL])), null);
});

test('a file whose length is not known needs at least two moments to be fitted', () => {
  assert.equal(plan.fitRefusal(plan.combineMoments([NORMAL], { knownLength: false })), 'unsure');
  assert.match(plan.fitNote(plan.combineMoments([NORMAL], { knownLength: false })), /does not say how long/);
  assert.equal(plan.fitRefusal(plan.combineMoments([NORMAL, NORMAL], { knownLength: false })), null);
  assert.equal(plan.fitRefusal(plan.combineMoments([NORMAL], { knownLength: true })), null);
  assert.match(plan.fitNote(plan.combineMoments([])), /Nothing could be measured/);
});

test('the Save window offers the chosen Format first, whatever the order of the list', () => {
  assert.deepEqual(plan.saveFilters('mp4').map((f) => f.extensions[0]), ['mp4', 'mov', 'mkv']);
  assert.deepEqual(plan.saveFilters('mkv').map((f) => f.extensions[0]), ['mkv', 'mp4', 'mov']);
  assert.deepEqual(plan.saveFilters('mov').map((f) => f.extensions[0]), ['mov', 'mp4', 'mkv']);
  assert.equal(plan.saveFilters('nonsense')[0].extensions[0], plan.DEFAULT_FORMAT);
});

test('footage that already spans the range gets no levels stage from the automatic grade', () => {
  const g = plan.autoGrade({ ymin: 16, ylow: 30, yavg: 120, yhigh: 220, ymax: 235, uavg: 128, vavg: 128, satavg: 30 });
  assert.equal(g.levels, null);
});

test('with nothing measured the automatic grade leaves every slider alone', () => {
  for (const nothing of [null, undefined, {}]) {
    assert.deepEqual(plan.autoGrade(nothing), plan.DEFAULT_GRADE);
  }
});

// ---------- looks ----------

test('no look is no look', () => {
  for (const name of ['none', null, undefined, 'nonsense']) {
    assert.equal(plan.lookCoefficients(name), null, `${String(name)}`);
  }
});

test('the VHS look carries both sides of every number it has', () => {
  const l = plan.lookCoefficients('vhs');
  assert.equal(l.name, 'vhs');
  assert.equal(l.noise, 18);
  assert.equal(l.noiseAmplitude, 0.12, 'the shader swing, derived from the ffmpeg strength');
  assert.equal(l.chromaShiftPx, 6);
  assert.equal(l.scanlinePeriod, 3);
  assert.equal(l.scanlineDepth, 0.11);
  assert.equal(l.contrast, 1.1);
  assert.equal(l.saturation, 1.2);
  assert.equal(l.vignette, true);
});

test('the grain look exists and can be reached, which it could not before', () => {
  // Nothing in the app this came from ever set a look to this, so the code was
  // there and unreachable. It works, so it is offered.
  const l = plan.lookCoefficients('grain');
  assert.equal(l.name, 'grain');
  assert.equal(l.noise, 8);
  assert.equal(l.contrast, 1.03);
  assert.equal(l.chromaShiftPx, 0, 'no chroma bleed, that is a tape thing');
  assert.equal(l.scanlineDepth, 0, 'and no scanlines');
  assert.equal(l.vignette, false);
});

test('the shader swing and the ffmpeg strength are one number, not two', () => {
  for (const name of ['vhs', 'grain']) {
    const l = plan.lookCoefficients(name);
    assert.equal(l.noiseAmplitude, Number((l.noise / plan.NOISE_SCALE).toFixed(4)), name);
  }
});

// ---------- what a job reads ----------

test('a job reads its video and its LUT, and nothing else', () => {
  assert.deepEqual(plan.inputPaths({ video: '/v/a.mp4', lut: '/l/c.cube' }), ['/v/a.mp4', '/l/c.cube']);
  assert.deepEqual(plan.inputPaths({ video: '/v/a.mp4' }), ['/v/a.mp4']);
  assert.deepEqual(plan.inputPaths({ video: '/v/a.mp4', lut: '' }), ['/v/a.mp4']);
  assert.deepEqual(plan.inputPaths(null), []);
});

test('the graded file is named after the video and lands beside it', () => {
  assert.equal(plan.outputPath('/clips/holiday.mp4', null, '.mp4'), '/clips/holiday-graded.mp4');
  assert.equal(plan.outputPathFor({ video: '/clips/holiday.mp4', output: { format: 'mov' } }),
    '/clips/holiday-graded.mov');
});

// ---------- validation ----------

const problemsOf = (job, m) => plan.validate(job, m).map((p) => `${p.level}: ${p.message}`);

test('a job with no video says so', () => {
  assert.ok(plan.validate({}, null).some((p) => p.level === 'error' && /no video/.test(p.message)));
});

test('a LUT that is not a cube file is refused', () => {
  const problems = plan.validate({ video: '/v/a.mp4', lut: '/l/thing.png' }, null);
  assert.ok(problems.some((p) => p.level === 'error' && /not a LUT/.test(p.message)));
});

test('a LUT together with the automatic correction is called out', () => {
  /*
   * The measurement is taken from the file on disk, which is the log picture.
   * The LUT runs first, so by the time the correction is applied the picture
   * it was derived from is gone. The app this came from never hit it only
   * because it would not let the two be chosen together.
   */
  const problems = plan.validate(
    { video: '/v/a.mp4', lut: '/l/c.cube', grade: 'auto' },
    { stats: FLAT }
  );
  assert.ok(problems.some((p) => p.level === 'warning' && /before the LUT/.test(p.message)),
    problemsOf({ video: '/v/a.mp4', lut: '/l/c.cube', grade: 'auto' }, { stats: FLAT }).join('\n'));
});

test('asking for automatic with nothing measured says what will happen instead', () => {
  const problems = plan.validate({ video: '/v/a.mp4', grade: 'auto' }, null);
  assert.ok(problems.some((p) => p.level === 'warning' && /gentle lift/.test(p.message)));
  assert.equal(plan.validate({ video: '/v/a.mp4', grade: 'auto' }, { stats: FLAT }).length, 0);
});

test('a slider off the end of its travel is an error, not a clamp nobody mentions', () => {
  const problems = plan.validate({ video: '/v/a.mp4', grade: { exposure: 400 } }, null);
  assert.ok(problems.some((p) => p.level === 'error' && /exposure is set to 400/.test(p.message)));
});

test('a grade that is not a grade is an error', () => {
  assert.ok(plan.validate({ video: '/v/a.mp4', grade: 'warmer' }, null)
    .some((p) => p.level === 'error' && /not a grade/.test(p.message)));
});

test('black and white points that would do nothing are a warning, not a failure', () => {
  const cases = [
    [{ lo: 0.6, hi: 0.4 }, /at or below/],
    [{ lo: 0.5, hi: 0.51 }, /almost on top/],
    [{ lo: -1, hi: 2 }, /outside the picture/],
    [{ lo: 'x', hi: 1 }, /not numbers/],
  ];
  for (const [levels, pattern] of cases) {
    const problems = plan.validate({ video: '/v/a.mp4', grade: { levels } }, null);
    assert.ok(problems.some((p) => p.level === 'warning' && pattern.test(p.message)),
      `${JSON.stringify(levels)} gave ${problemsOf({ video: '/v/a.mp4', grade: { levels } }, null).join(', ')}`);
    assert.ok(!problems.some((p) => p.level === 'error'), 'and nothing here stops the export');
  }
});

test('a look nobody has heard of falls back rather than failing', () => {
  const problems = plan.validate({ video: '/v/a.mp4', look: 'sepia' }, null);
  assert.ok(problems.some((p) => p.level === 'warning' && /not one of the looks/.test(p.message)));
  assert.ok(!problems.some((p) => p.level === 'error'));
});

test('footage with no range in it is flagged before it is stretched', () => {
  const problems = plan.validate({ video: '/v/a.mp4' }, { stats: { ylow: 100, yhigh: 110 } });
  assert.ok(problems.some((p) => p.level === 'warning' && /noise up with it/.test(p.message)));
});

test('a format nothing can write is an error', () => {
  assert.ok(plan.validate({ video: '/v/a.mp4', output: { format: 'avi' } }, null)
    .some((p) => p.level === 'error' && /not a format/.test(p.message)));
});

test('a job with everything right has nothing to say about it', () => {
  const problems = plan.validate({
    video: '/clips/a.mp4',
    lut: '/luts/convert.cube',
    grade: { exposure: 10, contrast: 5 },
    look: 'vhs',
    output: { dir: '/out', format: 'mp4', path: '/out/a-graded.mp4' },
  }, { width: 1920, height: 1080, duration: 30, fps: 30, hasAudio: true, stats: FLAT });
  assert.deepEqual(problems, []);
});

test('a typed save name keeps its dots: only a format this writes counts as an extension', () => {
  assert.equal(plan.nameWithExtension('/o/Dr. Smith interview', 'mp4'), '/o/Dr. Smith interview.mp4');
  assert.equal(plan.nameWithExtension('/o/clip.MOV', 'mp4'), '/o/clip.MOV');
  assert.equal(plan.nameWithExtension('/o/a.b.c', 'mkv'), '/o/a.b.c.mkv');
  assert.equal(plan.nameWithExtension('/o/a.v2/talk', 'mov'), '/o/a.v2/talk.mov');
  assert.equal(plan.nameWithExtension('/o/holiday.', 'mov'), '/o/holiday.mov');
  assert.equal(plan.nameWithExtension('/o/x.mkv', undefined), '/o/x.mkv');
});

// Full range: something near black and something near white in the picture.
const span = (over) => ({ ymin: 16, ylow: 30, yavg: 125, yhigh: 210, ymax: 235, uavg: 128, vavg: 128, satavg: 25, ...over });

test('a clip that is dark, bright or soft on purpose keeps most of its character', () => {
  const night = plan.autoGrade(span({ ylow: 18, yavg: 62, yhigh: 110 }));
  assert.ok(night.exposure <= 6, `night was lifted by ${night.exposure}`);
  assert.ok(night.highlights <= 5, `night highlights ${night.highlights}`);
  const snow = plan.autoGrade(span({ ylow: 118, yavg: 195, yhigh: 220 }));
  assert.ok(snow.exposure >= -8 && snow.shadows >= -6, JSON.stringify(snow));
  // Fog: nothing near black and nothing near white, so little is stretched.
  const fog = span({ ymin: 100, ylow: 120, yavg: 148, yhigh: 170, ymax: 180 });
  const g = plan.autoGrade(fog);
  assert.ok(g.levels.lo < 0.18 && g.levels.hi > 0.84, JSON.stringify(g.levels));
  assert.ok(g.exposure >= -5 && g.shadows >= -6, JSON.stringify(g));
});

test('an ordinary clip, and one that is under or overexposed, is fitted in full', () => {
  // The sliders of the release, figure for figure.
  assert.deepEqual(plan.autoGrade(span()),
    { exposure: -3, contrast: 8, temperature: 0, tint: 0, saturation: 12, highlights: 2, shadows: -5, levels: null });
  // Underexposed: nothing anywhere near white.
  assert.deepEqual(plan.autoGrade(span({ ylow: 20, yavg: 60, yhigh: 90, ymax: 110 })),
    { exposure: -2, contrast: 8, temperature: 0, tint: 0, saturation: 12, highlights: 12, shadows: -1, levels: { lo: 0, hi: 0.4392 } });
  // Flat log-like footage: as soft as fog, but no brighter than an ordinary clip.
  const flat = plan.autoGrade(span({ ymin: 85, ylow: 100, yavg: 121, yhigh: 134, ymax: 150 }));
  assert.ok(flat.levels.lo > 0.25 && flat.levels.hi < 0.65 && flat.shadows === -20, JSON.stringify(flat));
  // Washed out: a large part of the picture at white, and nothing dark.
  assert.deepEqual(plan.autoGrade(span({ ymin: 70, ylow: 130, yavg: 200, yhigh: 235 })),
    { exposure: -30, contrast: 8, temperature: 0, tint: 0, saturation: 12, highlights: 0, shadows: -20, levels: { lo: 0.2366, hi: 1 } });
});
