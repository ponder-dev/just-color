'use strict';

/*
 * Tests for the colour cast estimate.
 *
 *   node test/cast.test.cjs
 *
 * cast.js is pure, so the pictures are made here: random surfaces under a
 * light whose colour is known, in linear light, then encoded as sRGB. No
 * ffmpeg and no files.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const cast = require('../src/cast.js');
const plan = require('../src/plan.js');
const { measuringHash } = require('../bench/lib.cjs');

/** The same numbers every run. */
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const encode = (v) => {
  const c = Math.min(1, Math.max(0, v));
  return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055));
};

/*
 * Surfaces in square tiles, lit by `light`. Each tile gets a grey level and a
 * colour of its own, so there are edges for the grey edge estimate.
 */
function scene(light, { width = 96, height = 64, tile = 4, seed = 1, surface } = {}) {
  const next = random(seed);
  // Real surfaces differ more in how light or dark they are than in colour.
  const reflect = surface || (() => {
    const level = 0.08 + 0.72 * next();
    return [level * (0.65 + 0.35 * next()), level * (0.65 + 0.35 * next()), level * (0.65 + 0.35 * next())];
  });
  const across = Math.ceil(width / tile);
  const tiles = Array.from({ length: across * Math.ceil(height / tile) }, () => reflect(next));
  const rgb = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const s = tiles[Math.floor(y / tile) * across + Math.floor(x / tile)];
      for (let k = 0; k < 3; k += 1) rgb[(y * width + x) * 3 + k] = encode(s[k] * light[k]);
    }
  }
  return { width, height, rgb };
}

function angle(a, b) {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  return (Math.acos(Math.min(1, dot / Math.hypot(...a) / Math.hypot(...b))) * 180) / Math.PI;
}

/** Fill the first `count` pixels, top rows first, as a wall coming into view would. */
function paint(frame, count, value) {
  const rgb = Uint8Array.from(frame.rgb);
  for (let i = 0; i < count; i += 1) rgb.set(value, i * 3);
  return { ...frame, rgb };
}

const WARM = [1, 0.82, 0.6];
const LIGHTS = [[1, 1, 1], WARM, [1, 0.7, 0.4], [0.72, 0.86, 1], [0.85, 1, 0.8]];

const finite = (r) => {
  for (const v of [...r.gains, ...r.raw, r.tint, r.w, r.sigma, r.pixels,
    ...Object.values(r.perEstimator).flat(), ...Object.values(cast.toSliders(r.gains))]) {
    assert.ok(Number.isFinite(v), `not finite: ${JSON.stringify(r)}`);
  }
  assert.ok(r.cct === null || Number.isFinite(r.cct));
};

test('each estimator finds the colour of a known light', () => {
  const worst = { shadesOfGrey: 0, greyEdge: 0, cheng: 0 };
  for (const light of LIGHTS) {
    for (let seed = 1; seed <= 4; seed += 1) {
      const found = cast.estimateFrame(scene(light, { seed, width: 160, height: 120 }));
      for (const name of Object.keys(worst)) worst[name] = Math.max(worst[name], angle(found[name], light));
    }
  }
  console.log('worst angular error, degrees:', JSON.stringify(worst));
  for (const [name, error] of Object.entries(worst)) assert.ok(error < 2, `${name}: ${error}`);
});

test('a balanced scene is left as it is', () => {
  const r = cast.estimateCast([scene([1, 1, 1]), scene([1, 1, 1], { seed: 2 })]);
  for (const g of r.gains) assert.ok(Math.abs(g - 1) < 0.02, `${r.gains}`);
  const s = cast.toSliders(r.gains);
  assert.ok(Math.abs(s.temperature) < 3 && Math.abs(s.tint) < 3, JSON.stringify(s));
});

test('a warm cast is corrected the right way, by part of the whole', () => {
  const r = cast.estimateCast([scene(WARM)]);
  assert.ok(r.gains[0] < 0.97 && r.gains[2] > 1.05, `${r.gains}`);
  assert.ok(r.raw[0] < r.gains[0] && r.raw[2] > r.gains[2], 'shrunk towards no change');
  assert.ok(r.cct > 3500 && r.cct < 5500, `${r.cct}`);
  assert.ok(cast.toSliders(r.gains).temperature < -5);
});

test('a lawn is one colour all over, so little is done to it', () => {
  const next = random(7);
  const lawn = scene([1, 1, 1], {
    tile: 2,
    surface: () => {
      const level = 0.4 + 1.2 * next();
      return [0.09 * level, 0.22 * level, 0.04 * level];
    },
  });
  const r = cast.estimateCast([lawn]);
  assert.ok(r.w < 0.05, `w ${r.w}`);
  for (const g of r.gains) assert.ok(Math.abs(Math.log(g)) < 0.04, `${r.gains}`);
});

/* Many colour families, as a furnished room has. */
function colourful(light, options = {}, seed = 11) {
  const next = random(seed);
  return scene(light, {
    ...options,
    surface: () => {
      const level = 0.08 + 0.72 * next();
      return [0, 1, 2].map(() => level * (0.3 + 0.7 * next()));
    },
  });
}

test('a strong cast that the estimates agree on is mostly taken out', () => {
  const r = cast.estimateCast([colourful([1, 0.7, 0.4])]);
  assert.ok(r.w > 0.5, `w ${r.w}`);
  assert.ok(r.w > 2 * cast.estimateCast([colourful([1, 0.96, 0.92])]).w, 'a slight one is mostly left');
});

test('tau decides how much of the correction is made', () => {
  const frames = [colourful(WARM)];
  assert.equal(cast.estimateCast(frames).w, cast.estimateCast(frames, { tau: cast.TAU }).w);
  assert.ok(cast.estimateCast(frames, { tau: 0.05 }).w > cast.estimateCast(frames).w);
  assert.ok(cast.estimateCast(frames, { tau: 10 }).w < 0.01);
});

test('nothing to measure gives no change and no broken numbers', () => {
  const flat = (width, height, value) => ({ width, height, rgb: new Uint8Array(width * height * 3).fill(value) });
  for (const frames of [[], [flat(64, 36, 0)], [flat(64, 36, 255)], [flat(1, 1, 128)], [flat(1, 1, 0)]]) {
    const r = cast.estimateCast(frames);
    finite(r);
    assert.equal(r.w, 0);
    assert.deepEqual(r.gains, [1, 1, 1]);
    assert.deepEqual(cast.toSliders(r.gains), { temperature: 0, tint: 0 });
  }
  finite(cast.estimateCast([flat(64, 36, 128)]));
});

test('the sliders give the mixer the gains, on encoded values', () => {
  const gains = [0.85, 1, 1.2];
  const mix = plan.gradeCoefficients({ ...plan.DEFAULT_GRADE, ...cast.toSliders(gains) }).mix;
  assert.ok(Math.abs(mix.rr / mix.gg - gains[0] ** (1 / 2.2)) < 0.003);
  assert.ok(Math.abs(mix.bb / mix.gg - gains[2] ** (1 / 2.2)) < 0.003);
  for (const extreme of [[0.01, 1, 9], [9, 1, 9], [0.1, 1, 0.1]]) {
    for (const v of Object.values(cast.toSliders(extreme))) assert.ok(Math.abs(v) <= 100);
  }
});

// ---------- no cliffs ----------

/** Run a sweep and report the largest change between one step and the next. */
function sweep(steps, framesAt) {
  const biggest = { gain: 0, slider: 0 };
  let before = null;
  for (let i = 0; i <= steps; i += 1) {
    const r = cast.estimateCast(framesAt(i / steps));
    finite(r);
    const now = { gains: r.gains, sliders: Object.values(cast.toSliders(r.gains)) };
    if (before) {
      now.gains.forEach((g, k) => { biggest.gain = Math.max(biggest.gain, Math.abs(g - before.gains[k])); });
      now.sliders.forEach((s, k) => { biggest.slider = Math.max(biggest.slider, Math.abs(s - before.sliders[k])); });
    }
    before = now;
  }
  return biggest;
}

/*
 * The bounds: a gain may move 0.015 and a slider 2.5 (of 100) in one step of a
 * cast. A step that hands a whole row's share of a 64 by 48 picture to another
 * colour is a larger change, and may move them 0.035 and 5.
 */
function smooth(name, biggest, { gain = 0.015, slider = 2.5 } = {}) {
  console.log(`${name}: biggest step, gain ${biggest.gain.toFixed(4)}, slider ${biggest.slider.toFixed(2)}`);
  assert.ok(biggest.gain < gain, `${name}: gain stepped ${biggest.gain}`);
  assert.ok(biggest.slider < slider, `${name}: slider stepped ${biggest.slider}`);
}

const SHARE = { gain: 0.035, slider: 5 };

const SMALL = { width: 64, height: 48 };

test('a cast that grows bit by bit is followed without a jump', () => {
  smooth('cool to warm', sweep(200, (t) => [scene([0.7 + 0.3 * Math.min(1, 2 * t), 0.85, 1 - 0.55 * Math.max(0, 2 * t - 1)], SMALL)]));
  smooth('green to magenta', sweep(200, (t) => [scene([1, 0.6 + 0.6 * t, 1], SMALL)]));
});

test('a colour that takes over the picture is let go without a jump', () => {
  const base = scene(WARM, SMALL);
  smooth('lawn taking over', sweep(200, (t) => [paint(base, Math.round(t * 3072), [70, 130, 40])]), SHARE);
});

test('pictures with more or fewer pixels to read change smoothly', () => {
  const base = scene(WARM, SMALL);
  smooth('black share', sweep(200, (t) => [paint(base, Math.round(t * 3072), [0, 0, 0])]), SHARE);
  smooth('few pixels', sweep(200, (t) => [paint(base, 3072 - Math.round(t * 1500), [0, 0, 0])]), SHARE);
});

test('more and more white, or clipped, pixels change nothing suddenly', () => {
  const base = scene(WARM, SMALL);
  smooth('white share', sweep(200, (t) => [paint(base, Math.round(t * 3072), [255, 255, 255])]), SHARE);
  smooth('one channel clipped', sweep(200, (t) => [paint(base, Math.round(t * 3072), [255, 200, 120])]), SHARE);
  smooth('brighter into clipping', sweep(200, (t) => [scene(WARM.map((v) => v * (1 + t)), SMALL)]), SHARE);
});

test('a second frame that drifts away from the first is weighed smoothly', () => {
  const first = scene(WARM, SMALL);
  smooth('two frames', sweep(200, (t) => [first, scene([1 - 0.3 * t, 0.82, 0.6 + 0.4 * t], { ...SMALL, seed: 3 })]));
});

/*
 * The finest test of a cliff: a quarter of the picture turns white so slowly
 * that only a few pixels change by one code at a time.
 */
test('pixels turning white one code at a time never move the answer in a jump', () => {
  const base = scene(WARM, SMALL);
  const white = paint(base, 768, [255, 255, 255]);
  const next = random(9);
  const dither = Float64Array.from(base.rgb, () => next() - 0.5);
  const at = (t) => [{
    ...base,
    rgb: base.rgb.map((v, i) => Math.max(0, Math.min(255, Math.round(v + t * (white.rgb[i] - v) + dither[i])))),
  }];
  smooth('turning white', sweep(1000, (t) => at(0.9 + 0.1 * t)), { gain: 0.015, slider: 2.5 });
});

/*
 * The share of the correction made rises fast with the size of the shift, so
 * sweep it on its own: a cast from none to strong, and surfaces from one
 * colour family to many.
 */
test('the share of the correction made rises without a jump', () => {
  smooth('no cast to strong', sweep(200, (t) => [scene([1, 1 - 0.3 * t, 1 - 0.6 * t], SMALL)]), SHARE);
  smooth('one material to many colours', sweep(200, (t) => {
    const next = random(5);
    return [scene(WARM, {
      ...SMALL,
      surface: () => {
        const level = 0.08 + 0.72 * next();
        return [0, 1, 2].map(() => level * (0.82 + 0.36 * t * (next() - 0.5)));
      },
    })];
  }), SHARE);
});

// ---------- one small thing, one odd frame ----------

/* A square of one colour, `side` pixels each way, on a frame. */
function patch(frame, side, colour) {
  const rgb = Uint8Array.from(frame.rgb);
  for (let y = 60; y < 60 + side; y += 1) {
    for (let x = 100; x < 100 + side; x += 1) rgb.set(colour, (y * frame.width + x) * 3);
  }
  return { ...frame, rgb };
}

const slidersOf = (frames) => cast.toSliders(cast.estimateCast(frames).gains);
const apart = (a, b) => Math.max(Math.abs(a.temperature - b.temperature), Math.abs(a.tint - b.tint));

test('a small bright thing of the colour the light lacks does not undo the correction', () => {
  for (const [light, colour] of [[[1, 0.7, 0.4], [40, 80, 220]], [[0.55, 0.75, 1], [220, 80, 40]]]) {
    const base = colourful(light, { width: 256, height: 144, tile: 8 });
    const without = slidersOf([base]);
    // Up to 19 by 19, one percent of the picture.
    for (const side of [1, 3, 6, 9, 14, 19]) {
      const far = apart(slidersOf([patch(base, side, colour)]), without);
      assert.ok(far <= 6, `${side} pixels square moved the sliders ${far.toFixed(1)}`);
    }
  }
});

test('a patch that grows moves the answer bit by bit, however large it gets', () => {
  const base = colourful([1, 0.7, 0.4], { width: 256, height: 144, tile: 8 });
  const grown = (count) => {
    const rgb = Uint8Array.from(base.rgb);
    for (let n = 0; n < count; n += 1) rgb.set([40, 80, 220], ((40 + Math.floor(n / 48)) * 256 + 100 + (n % 48)) * 3);
    return [{ ...base, rgb }];
  };
  // 48 pixels a step, to 5 percent of the picture. From about one percent the
  // thing is a real part of the picture and counts, so the answer moves, but
  // never all at once.
  smooth('patch', sweep(40, (t) => grown(Math.round(t * 40) * 48)), { gain: 0.095, slider: 14 });
});

test('one odd frame among eight barely moves the answer', () => {
  const warm = Array.from({ length: 7 }, (_, i) => colourful(WARM, {}, 20 + i));
  const without = slidersOf(warm);
  for (const odd of [colourful([0.3, 0.5, 1], {}, 40), scene([1, 1, 1], { surface: () => [0.02, 0.05, 0.6] })]) {
    const far = apart(slidersOf([...warm, odd]), without);
    assert.ok(far <= 5, `the eighth frame moved the sliders ${far.toFixed(1)}`);
  }
});

// ---------- what the parts are for ----------

/* Frames as estimateFrame reads them, with all three estimates at `u`. */
const reading = (u) => ({ shadesOfGrey: u, greyEdge: u, cheng: u, edges: 1, variety: 1, pixels: 5000 });

test('readings that disagree are believed less than readings that agree', () => {
  const light = (k) => [Math.exp(0.35 * k), 1, Math.exp(-0.55 * k)];
  const agree = cast.castFrom([reading(light(1)), reading(light(1)), reading(light(1))]);
  const disagree = cast.castFrom([reading(light(0.4)), reading(light(1)), reading(light(1.6))]);
  assert.ok(Math.abs(disagree.raw[2] / agree.raw[2] - 1) < 0.1, 'the same middle');
  assert.ok(disagree.w < 0.85 * agree.w, `${disagree.w} against ${agree.w}`);
  // The same between the three estimators of one frame.
  const split = cast.castFrom([{ ...reading(light(1)), shadesOfGrey: light(0.4), cheng: light(1.6) }]);
  assert.ok(split.w < 0.85 * cast.castFrom([reading(light(1))]).w, `${split.w}`);
});

test('the estimators see the light where the average colour does not', () => {
  // A dim green wall fills most of the picture; the pale things on it carry the light.
  const next = random(31);
  const wall = scene(WARM, {
    width: 160,
    height: 120,
    surface: () => {
      if (next() < 0.85) return [0.03, 0.2, 0.03];
      const level = 0.3 + 0.6 * next();
      return [level, level, level];
    },
  });
  const mean = [0, 0, 0];
  for (let i = 0; i < wall.rgb.length; i += 3) {
    for (let k = 0; k < 3; k += 1) mean[k] += ((wall.rgb[i + k] / 255) ** 2.2);
  }
  assert.ok(angle(mean, WARM) > 15, 'the average is far from the light');
  const found = cast.estimateFrame(wall);
  for (const name of ['shadesOfGrey', 'greyEdge', 'cheng']) {
    // Grey edge also reads the green edges between the wall and what is on it.
    assert.ok(angle(found[name], WARM) < angle(mean, WARM) / 2, `${name}: ${angle(found[name], WARM).toFixed(1)}`);
  }
});

test('a nearly black picture with a few coloured pixels is all but left alone', () => {
  const dark = colourful([1, 0.7, 0.4], { width: 256, height: 144, tile: 4 });
  const rgb = new Uint8Array(dark.rgb.length);
  // A lit sign: 20 by 15 pixels of the scene, the rest black.
  for (let y = 50; y < 65; y += 1) rgb.set(dark.rgb.subarray((y * 256 + 100) * 3, (y * 256 + 120) * 3), (y * 256 + 100) * 3);
  const r = cast.estimateCast([{ ...dark, rgb }]);
  assert.ok(r.pixels > 150 && r.pixels < 400, `${r.pixels} pixels`);
  assert.ok(r.w < 0.15, `w ${r.w}`);
});

// ---------- strength, tint and the sliders ----------

/* What is left of a light, in degrees, after the gains. */
const left = (light, gains) => angle(light.map((v, i) => v * gains[i]), [1, 1, 1]);

/*
 * Degrees left of each cast on a many-coloured scene, a little above what the
 * estimate reaches. Leaving correct pictures alone comes first, so a slight
 * cast, a cool one and a green one are mostly left.
 */
const CAST_LEFT = [
  ['2700 K', [1.4, 0.619, 0.141], 15.5],
  ['3200 K', [1.4, 0.767, 0.274], 17.5],
  ['4000 K', [1.4, 0.969, 0.532], 18],
  ['5000 K', [1.191, 1, 0.755], 6.5],
  ['warm lamp', WARM, 5.5],
  ['10000 K', [0.828, 1, 1.367], 10.6],
  ['green', [0.85, 1, 0.8], 5.1],
  ['magenta', [1, 0.85, 1], 3.9],
];
const GREENS = [[0.85, 1, 0.8], [0.82, 1, 0.9]];

test('a cast is taken out as far as the estimate is meant to reach', () => {
  // Light, and the most that may be left of it, in degrees.
  for (const [name, light, most] of CAST_LEFT) {
    const r = cast.estimateCast([colourful(light, { width: 160, height: 120 })]);
    assert.ok(left(light, r.gains) <= most, `${name}: ${left(light, r.gains).toFixed(1)} left of ${left(light, [1, 1, 1]).toFixed(1)}`);
  }
});

test('a green light gets a tint the right way, and not a large one', () => {
  for (const light of GREENS) {
    const { tint } = slidersOf([colourful(light)]);
    assert.ok(tint >= 1 && tint <= 25, `tint ${tint.toFixed(1)} for ${light}`);
  }
  for (const light of GREENS.map(([r, g, b]) => [g, r, b])) {
    assert.ok(slidersOf([colourful(light)]).tint <= 0.5);
  }
});

test('past the end of the temperature slider a grey is left warm, never pink', () => {
  // Light at 2700 K and 2000 K beside daylight, and the gains that undo it all.
  for (const light of [[1.93, 1, 0.19], [2.78, 1, 0.02], [1.77, 1, 0.27], [1.5, 1, 0.2]]) {
    const s = cast.toSliders(light.map((v) => 1 / v));
    const mix = plan.gradeCoefficients({ ...plan.DEFAULT_GRADE, ...s }).mix;
    const encoded = light.map((v) => v ** (1 / 2.2));
    const [r, g, b] = [encoded[0] * mix.rr, encoded[1] * mix.gg, encoded[2] * mix.bb];
    // What is left is the same light, weaker: red against blue and green agree.
    const asLit = Math.log(encoded[0] / encoded[1]) / Math.log(encoded[2] / encoded[1]);
    const after = Math.log(r / g) / Math.log(b / g);
    assert.ok(Math.abs(Math.log(b / g)) > 0.02, 'the slider does not reach all of it');
    assert.ok(r >= g && g >= b, `warm left: ${[r, g, b].map((v) => (v / g).toFixed(3))}`);
    assert.ok(Math.abs(after - asLit) < 0.05, `${light}: ${[r, g, b].map((v) => (v / g).toFixed(3))}`);
  }
});

/*
 * An amber frame with next to no blue in it, and something white. The white is
 * bright in the channel the rest lacks, however little of it there is.
 */
function amber(blue, side) {
  const colours = [[200, 100, blue], [200, 160, blue], [120, 60, blue], [140, 140, blue]];
  let i = 0;
  const base = scene([1, 1, 1], { width: 256, height: 144, tile: 8, surface: () => [0, 0, 0] });
  for (let y = 0; y < base.height; y += 1) {
    for (let x = 0; x < base.width; x += 1) base.rgb.set(colours[(((y >> 3) * 5) + (x >> 3)) % 4], (i++) * 3);
  }
  return patch(base, side, [230, 230, 230]);
}

test('a small white thing in a frame with no blue at all is eased, with no step at zero', () => {
  // 19 by 19 is one percent of the picture.
  const none = slidersOf([amber(0, 0)]);
  for (const side of [6, 14, 19]) {
    const zero = slidersOf([amber(0, side)]);
    const one = slidersOf([amber(1, side)]);
    assert.ok(apart(zero, one) <= 8, `${side}: blue 0 and blue 1 are ${apart(zero, one).toFixed(1)} apart`);
    assert.ok(apart(zero, none) <= 8, `${side}: the white moved the sliders ${apart(zero, none).toFixed(1)}`);
  }
});

test('a small bright thing on one material does not make it look like many colours', () => {
  // Linear colours of turf, dry grass, sand and skin.
  const materials = { turf: [0.09, 0.22, 0.04], 'dry grass': [0.55, 0.38, 0.13], sand: [0.68, 0.53, 0.34], skin: [0.6, 0.36, 0.25] };
  for (const [name, colour] of Object.entries(materials)) {
    for (const light of [[1, 1, 1], WARM]) {
      const next = random(7);
      const bare = scene(light, {
        width: 256,
        height: 144,
        tile: 2,
        surface: () => {
          const level = 0.4 + 0.8 * next();
          return colour.map((v) => v * level * (0.93 + 0.14 * next()));
        },
      });
      // 26 by 26, not quite two percent of the picture.
      for (const thing of [[220, 40, 40], [40, 80, 220], [240, 240, 240]]) {
        const far = apart(slidersOf([patch(bare, 26, thing)]), slidersOf([bare]));
        assert.ok(far <= 6, `${name} under ${light}, ${thing}: the sliders moved ${far.toFixed(1)}`);
      }
    }
  }
});

test('the figures the benchmark recorded are for the code as it is', () => {
  const root = path.join(__dirname, '..');
  const { constants, code } = JSON.parse(fs.readFileSync(path.join(root, 'bench', 'expected.json'), 'utf8'));
  const source = fs.readFileSync(path.join(root, 'src', 'cast.js'), 'utf8');
  const block = source.slice(source.indexOf('// Set on one fixed half'), source.indexOf('// From the papers.'));
  const now = Object.fromEntries([...block.matchAll(/^const (\w+) = ([0-9.]+);/gm)].map((m) => [m[1], Number(m[2])]));
  const stale = 'bench/expected.json is stale: run node bench/bench-cast.cjs --write-expected';
  assert.deepEqual(now, constants, stale);
  assert.equal(measuringHash(), code, stale);
});
