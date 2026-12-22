'use strict';

/*
 * The open choices (SWITCHES.md), each side of each one.
 *
 *   cast strength   plan.autoGrade, the generated clips below, and --cast
 *   grain size      engine.buildRender, a real encode, and --full-grain
 *   lossless        the constant is covered in test/switches-window.test.cjs,
 *                   which flips it in a real window
 *
 * The clips are generated here (a neutral picture through a channel mixer),
 * never footage. Needs ffmpeg for the parts that grade a picture; without one
 * those are skipped and the arithmetic still runs.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const plan = require('../src/plan.js');
const engine = require('../src/engine.cjs');
const switches = require('../src/switches.js');
const binaries = require('../src/kit/binaries.cjs');

const ROOT = path.join(__dirname, '..');
const CLI = path.join(ROOT, 'src', 'cli.cjs');
let FFMPEG = null;
let FFPROBE = null;
try {
  FFMPEG = binaries.binary('ffmpeg', { root: path.join(__dirname, '..'), allowPath: true });
  FFPROBE = binaries.binary('ffprobe', { root: path.join(__dirname, '..'), allowPath: true });
} catch (err) { /* the picture tests skip */ }
const REAL = Boolean(FFMPEG && FFPROBE);

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'justcolor-switches-'));
test.after(() => fs.rmSync(work, { recursive: true, force: true }));

const bins = () => ({ ffmpeg: FFMPEG, ffprobe: FFPROBE });
const jobFor = (file, grade, look = 'none') => ({ video: file, grade, look, output: { format: 'mp4', dir: null, path: null } });

/*
 * A neutral picture with some range, tagged as BT.709, then pushed towards a
 * colour. The mixer gains are the cast: red to blue 1.0 to 0.84 is a golden
 * hour, 1.0 to 0.58 a strong orange, 0.6 to 1.0 a strong blue, and the flat
 * grey is a neutral picture squeezed into a narrow range.
 */
const NEUTRAL = 'gradients=s=640x360:r=25:d=3:speed=0.02:nb_colors=5:c0=0x181818:c1=0xe8e8e8:c2=0x606060:c3=0xa0a0a0:c4=0x303030:seed=3,format=gray,format=gbrp';
const CLIPS = {
  neutral: 'colorchannelmixer=1:0:0:0:0:1:0:0:0:0:1',
  dimBlue: 'colorchannelmixer=rr=0.72:gg=0.80:bb=0.88',
  strongBlue: 'colorchannelmixer=rr=0.6:gg=0.85:bb=1.0',
  strongOrange: 'colorchannelmixer=rr=1.0:gg=0.82:bb=0.58',
  goldenHour: 'colorchannelmixer=rr=1.0:gg=0.95:bb=0.88',
  flatGrey: 'colorchannelmixer=rr=0.45:gg=0.45:bb=0.45,eq=brightness=0.18',
};
const made = {};
function clip(name) {
  if (made[name]) return made[name];
  const file = path.join(work, `${name}.mp4`);
  execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `${NEUTRAL},${CLIPS[name]},format=yuv420p`,
    '-c:v', 'libx264', '-crf', '14', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', file]);
  made[name] = file;
  return file;
}

/* --- the defaults ------------------------------------------------------- */

test('the defaults are the owner\'s: full correction, capped grain, the lossless control shown', () => {
  assert.equal(switches.castStrength, 'fully');
  assert.equal(switches.grainSize, 'capped');
  assert.equal(switches.windowLossless, true);
  assert.ok(plan.CAST_STRENGTHS.includes(switches.castStrength));
  assert.ok(plan.GRAIN_SIZES.includes(switches.grainSize));
});

/* --- cast strength: the arithmetic -------------------------------------- */

const measuredStats = (y, u, v, extra = {}) => ({ ymin: 20, ylow: 40, yavg: y, yhigh: 200, ymax: 220, uavg: u, vavg: v, satavg: 30, ...extra });
// A made up picture that is grey all over, so its greys are its average colour.
function stats(y, u, v) {
  const yy = (y - 16) / 219;
  const du = (u - 128) / 224;
  const dv = (v - 128) / 224;
  return measuredStats(y, u, v, { neutral: { bands: 3, share: 1, r: yy + 1.5748 * dv, g: yy - 0.1873 * du - 0.4681 * dv, b: yy + 1.8556 * du } });
}

test('the share of the correction rises from nothing at the floor to all of it at the top', () => {
  assert.equal(plan.castShare(1), 0);
  assert.equal(plan.castShare(plan.CAST_FLOOR), 0);
  assert.equal(plan.castShare(plan.CAST_FULL), 1);
  assert.equal(plan.castShare(3), 1);
  const mid = plan.castShare((plan.CAST_FLOOR + plan.CAST_FULL) / 2);
  assert.ok(mid > 0.45 && mid < 0.55, `halfway reads ${mid}`);
  assert.ok(plan.CAST_FLOOR < plan.CAST_FULL);
});

test('gently is the grade as it always was, and is what no option at all gives', () => {
  const warm = stats(110, 118, 140);
  assert.deepEqual(plan.autoGrade(warm), plan.autoGrade(warm, { strength: 'gently' }));
  assert.deepEqual(plan.autoGrade(warm), plan.autoGrade(warm, { strength: 'nonsense' }));
  assert.equal(plan.autoGrade(warm, { strength: 'gently' }).temperature, Math.round((-(140 - 128) + (118 - 128)) * 1.1));
});

test('fully corrects a clear cast further than gently, in the same direction, and never past the slider', () => {
  const orange = stats(110, 108, 146);   // red well over blue
  const blue = stats(110, 150, 112);
  for (const [name, st, sign] of [['orange', orange, -1], ['blue', blue, 1]]) {
    const full = plan.autoGrade(st, { strength: 'fully' }).temperature;
    const gentle = plan.autoGrade(st, { strength: 'gently' }).temperature;
    assert.equal(Math.sign(full), sign, `${name} is pulled the right way`);
    assert.equal(Math.sign(gentle), sign);
    assert.ok(Math.abs(full) > Math.abs(gentle), `${name}: ${full} against ${gentle}`);
    assert.ok(Math.abs(full) <= plan.SLIDER_MAX);
  }
});

test('fully leaves a mild deliberate warmth alone, gently still moves it', () => {
  const golden = stats(110, 123, 131);   // a red to blue ratio of about 1.15
  assert.ok(plan.castSize(golden) < plan.CAST_FLOOR, `reads ${plan.castSize(golden)}`);
  assert.equal(plan.autoGrade(golden, { strength: 'fully' }).temperature, 0);
  assert.notEqual(plan.autoGrade(golden, { strength: 'gently' }).temperature, 0);
});

test('a cool or green cast is corrected however mild, on both white balance sliders', () => {
  const coolish = stats(110, 134, 125);   // a mild blue, under the warm floor
  assert.ok(plan.castSize(coolish) < plan.CAST_FLOOR && plan.castSize(coolish) > plan.COOL_FULL, `reads ${plan.castSize(coolish)}`);
  assert.ok(plan.autoGrade(coolish, { strength: 'fully' }).temperature > 0);
  const green = stats(110, 118, 118);
  assert.ok(plan.autoGrade(green, { strength: 'fully' }).tint > 0, 'green is taken out with magenta');
  const neutral = stats(110, 128, 128);
  const g = plan.autoGrade(neutral, { strength: 'fully' });
  assert.equal(g.temperature, 0);
  assert.equal(g.tint, 0);
});

test('fully changes only the white balance sliders, and the refusals stand', () => {
  const orange = stats(110, 108, 146);
  const a = plan.autoGrade(orange, { strength: 'fully' });
  const b = plan.autoGrade(orange, { strength: 'gently' });
  assert.deepEqual({ ...a, temperature: 0, tint: 0 }, { ...b, temperature: 0, tint: 0 });
  const black = { ymin: 16, ylow: 17, yavg: 18, yhigh: 22, ymax: 30, uavg: 100, vavg: 160, satavg: 2 };
  assert.deepEqual(plan.autoGrade(black, { strength: 'fully' }), plan.DEFAULT_GRADE);
  assert.deepEqual(plan.autoGrade(null, { strength: 'fully' }), plan.DEFAULT_GRADE);
});

/* --- cast strength: generated clips, measured before and after ---------- */

async function graded(name, strength) {
  const file = clip(name);
  const m = await engine.probe(bins(), file);
  const g = plan.autoGrade(m.stats, { strength });
  const out = path.join(work, `${name}-${strength}.mp4`);
  await engine.render(FFMPEG, jobFor(file, g), m, { out });
  const after = await engine.probe(bins(), out);
  return { before: plan.castSize(m.stats), after: plan.castSize(after.stats), temperature: g.temperature };
}

test('a strong blue and a strong orange come out nearer neutral fully than gently', { skip: !REAL, timeout: 120000 }, async () => {
  for (const name of ['strongBlue', 'strongOrange']) {
    const full = await graded(name, 'fully');
    const gentle = await graded(name, 'gently');
    assert.ok(full.before > plan.CAST_FULL, `${name} is a clear cast (${full.before})`);
    assert.ok(full.after < gentle.after - 0.2, `${name}: ${full.after} fully against ${gentle.after} gently`);
    assert.ok(full.after < full.before - 0.2, `${name}: fully took it from ${full.before} to ${full.after}`);
    // The gentle grade used to leave a cast bigger than it found it, once the stretch had run.
    assert.ok(gentle.after >= gentle.before - 0.15, `${name}: gently ${gentle.before} to ${gentle.after}`);
  }
});

test('a gentle golden hour is left alone fully, and a flat grey frame is left grey', { skip: !REAL, timeout: 120000 }, async () => {
  const golden = await graded('goldenHour', 'fully');
  assert.ok(golden.before < plan.CAST_FLOOR - 0.03, `the golden hour clip reads ${golden.before}`);
  assert.equal(golden.temperature, 0);
  for (const strength of ['fully', 'gently']) {
    const grey = await graded('flatGrey', strength);
    // Gently has no floor, so it may nudge by a point on the measurement's own noise.
    assert.ok(strength === 'fully' ? grey.temperature === 0 : Math.abs(grey.temperature) <= 2, `grey, ${strength}: ${grey.temperature}`);
    // The clip's own two codes of green, multiplied by the stretch of so flat a picture.
    assert.ok(grey.after < 1.15, `grey stays grey (${grey.after})`);
  }
});

test('the strong casts and the golden hour sit either side of the floor, with room', { skip: !REAL, timeout: 120000 }, async () => {
  const read = async (n) => plan.castSize((await engine.probe(bins(), clip(n))).stats);
  const golden = await read('goldenHour');
  const orange = await read('strongOrange');
  const blue = await read('strongBlue');
  assert.ok(golden < plan.CAST_FLOOR - 0.03 && golden > 1.05, `golden ${golden}`);
  assert.ok(orange > plan.CAST_FULL && blue > plan.CAST_FULL, `orange ${orange}, blue ${blue}`);
});

// The picture's average red, green and blue, out of 255.
function means(file) {
  const raw = execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-vf', 'scale=160:90:flags=area,format=rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 64 * 1024 * 1024 });
  return [0, 1, 2].map((c) => {
    let sum = 0;
    for (let i = c; i < raw.length; i += 3) sum += raw[i];
    return sum / (raw.length / 3);
  });
}
const spread = (m) => Math.max(...m) - Math.min(...m);

test('--auto takes a dark, cool clip to even channels, and leaves a neutral one neutral', { skip: !REAL, timeout: 120000 }, () => {
  for (const [name, before, after] of [['dimBlue', 12, 6], ['neutral', null, 6]]) {
    const file = clip(name);
    // A neutral clip's few levels are the generator's and the 8 bit round trip
    // through RGB, so it is also checked that no white balance was applied.
    const out = path.join(work, `${name}-auto.mp4`);
    const r = cli([file, '--auto', '-o', out, '--quiet']);
    assert.equal(r.status, 0, r.stderr);
    if (before) assert.ok(spread(means(file)) > before, `${name} starts tinted: ${means(file)}`);
    else {
      const g = JSON.parse(cli([file, '--auto', '--dry-run', '--json']).stdout.split('\n')[0]).grade;
      assert.deepEqual([g.temperature, g.tint], [0, 0]);
    }
    assert.ok(spread(means(out)) < after, `${name} comes out even: ${means(out)}`);
  }
});

/* --- only the greys say what the light is -------------------------------- */

const grey = (r, g, b, share = 1) => measuredStats(110, 128, 128, { neutral: { share, r, g, b, bands: 3 } });
const balance = (st) => {
  const g = plan.autoGrade(st, { strength: 'fully' });
  return [g.temperature, g.tint];
};

test('no step where red meets green: a code either side gives nearly the same correction', () => {
  const at = (r, g, b) => balance(grey(r / 255, g / 255, b / 255));
  const apart = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
  assert.ok(apart(at(130, 128, 115), at(128, 130, 115)) <= 3);
  // The strongest casts move about five points a code, and here two channels
  // change by one each; the old warm or not warm switch jumped by 47.
  for (let blue = 60; blue <= 127; blue++) {
    assert.ok(apart(at(128, 127, blue), at(127, 128, blue)) <= 10, `blue ${blue}`);
  }
});

test('next to no grey corrects nothing, and the correction fades in with the greys', () => {
  const blue = (share) => balance(grey(0.4, 0.45, 0.5, share));
  assert.deepEqual(blue(plan.GREY_MIN - 0.01), [0, 0]);
  const half = blue((plan.GREY_MIN + plan.GREY_FULL) / 2)[0];
  assert.ok(half > 0 && half < blue(1)[0], `${half} against ${blue(1)[0]}`);
});

test('grey is counted by saturation, leaving out black and clipped pixels', () => {
  const pixels = (...list) => Buffer.from(list.flat());
  const got = plan.neutralColour(pixels([100, 110, 120], [80, 120, 40], [5, 5, 5], [255, 255, 255]));
  assert.equal(got.share, 0.25);
  assert.ok(Math.abs(got.b - 120 / 255) < 1e-9);
  assert.equal(plan.neutralColour(Buffer.alloc(0)), null);
});

test('a cast has to show at three brightnesses for the sliders\' whole travel, and at two for any', () => {
  const at = (bands) => balance(measuredStats(110, 128, 128, { neutral: { share: 1, r: 0.3, g: 0.45, b: 0.6, bands } }));
  assert.deepEqual(at(1), [0, 0]);
  assert.ok(at(2).every((v) => Math.abs(v) <= plan.CAST_UNSURE_SLIDER) && at(2)[0] > 0, `${at(2)}`);
  assert.ok(at(3)[0] > plan.CAST_UNSURE_SLIDER, `${at(3)}`);
});

test('greys tinted alike in shadows, middles and highlights are three bands; one tint in one band is one', () => {
  const pixels = (...list) => Buffer.from(list.flatMap((p) => Array(100).fill(p).flat()));
  assert.ok(plan.neutralColour(pixels([40, 45, 50], [120, 135, 150], [184, 207, 230])).bands > 2.9);
  assert.ok(plan.neutralColour(pixels([135, 181, 210], [140, 186, 215])).bands <= 1);
  // A tinted band beside grey ones is not the light.
  assert.ok(plan.neutralColour(pixels([50, 50, 50], [110, 110, 110], [150, 190, 230])).r > 0.3);
  assert.ok(plan.castSize(measuredStats(110, 128, 128, { neutral: plan.neutralColour(pixels([50, 50, 50], [110, 110, 110], [150, 190, 230])) })) < plan.COOL_FULL);
});

// A sky: one pale colour, flat or a gentle gradient, over a dark foreground and
// with a white cloud, which give the picture the range a fit needs.
const SKIES = { flatPale: ['0xa8c4dc', '0xa8c4dc'], paleGradient: ['0x9cc0e4', '0xbcd6ee'], clear: ['0x87b5e8', '0x87b5e8'], clearGradient: ['0x78aae0', '0x9cc4ee'], deepGradient: ['0x5c8cc8', '0xc0dcf4'] };

test('a sky that fills the picture is left alone, and says why', { skip: !REAL, timeout: 180000 }, async () => {
  const land = 'drawbox=x=0:y=320:w=640:h=40:color=0x0c0c0c:t=fill,drawbox=x=300:y=60:w=60:h=30:color=0xfcfcfc:t=fill';
  for (const [name, [a, b]] of Object.entries(SKIES)) {
    const file = path.join(work, `${name}.mp4`);
    execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `gradients=s=640x360:r=25:d=2:speed=0.02:n=2:c0=${a}:c1=${b}:seed=5,format=gbrp,${land},format=yuv420p`,
      '-c:v', 'libx264', '-crf', '14', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', file]);
    const m = await engine.probe(bins(), file);
    assert.equal(plan.fitRefusal(m.stats), null, `${name} is fitted, so the colour was really looked at`);
    assert.ok(balance(m.stats).every((v) => Math.abs(v) <= 4), `${name}: ${balance(m.stats)}, ${JSON.stringify(m.stats.neutral)}`);
    assert.doesNotMatch(plan.fitNote(m.stats), /mostly one colour/);
    if (name.startsWith('clear')) assert.match(plan.fitNote(m.stats, { strength: 'fully' }), /mostly one colour/);
  }
});

// Mostly one colour, with or without a few grey things in it.
const SCENES = {
  lawn: ['0x50782a', '0x6a9636'],
  sea: ['0x1f6f96', '0x2d8ab0'],
  sunset: ['0xe8742a', '0xf29a48'],
};
function scene(name, withGreys) {
  const [a, b] = SCENES[name];
  const file = path.join(work, `${name}-${withGreys ? 'greys' : 'bare'}.mp4`);
  const greys = withGreys ? ',drawbox=x=40:y=250:w=160:h=80:color=0x808080:t=fill,drawbox=x=420:y=40:w=120:h=80:color=0xc0c0c0:t=fill' : '';
  execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `gradients=s=640x360:r=25:d=2:speed=0.02:c0=${a}:c1=${b}:seed=5,format=gbrp${greys},format=yuv420p`,
    '-c:v', 'libx264', '-crf', '14', file]);
  return file;
}

test('a lawn, the sea and a sunset keep their colour, with a few greys in them or none', { skip: !REAL, timeout: 180000 }, async () => {
  for (const name of Object.keys(SCENES)) {
    for (const withGreys of [true, false]) {
      const m = await engine.probe(bins(), scene(name, withGreys));
      const got = balance(m.stats);
      assert.ok(got.every((v) => Math.abs(v) <= 4), `${name}, ${withGreys ? 'with' : 'no'} greys: ${got}, ${JSON.stringify(m.stats.neutral)}`);
      if (withGreys) assert.ok(m.stats.neutral.share > plan.GREY_FULL, `${name}: the greys were seen (${m.stats.neutral.share})`);
    }
  }
});

/* --- cast strength on the command line ---------------------------------- */

const cli = (args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
const dry = (file, extra) => {
  const r = cli([file, '--auto', '--dry-run', '--json', ...extra]);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.split('\n')[0]);
};

test('--cast picks the side, the default is the constant, and a wrong word is refused', { skip: !REAL, timeout: 120000 }, () => {
  const file = clip('strongOrange');
  const none = dry(file, []);
  const fully = dry(file, ['--cast', 'fully']);
  const gently = dry(file, ['--cast', 'gently']);
  assert.equal(none.grade.temperature, fully.grade.temperature, 'no flag is the default, fully');
  assert.ok(Math.abs(fully.grade.temperature) > Math.abs(gently.grade.temperature));
  const bad = cli([file, '--auto', '--dry-run', '--cast', 'loudly']);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--cast loudly: pick one of fully, gently/);
  const described = JSON.parse(cli(['--describe']).stdout);
  const opt = described.options.find((o) => o.name === 'cast');
  assert.equal(opt.default, switches.castStrength);
  assert.deepEqual(opt.values, plan.CAST_STRENGTHS);
});

/* --- grain size: the arithmetic ----------------------------------------- */

const measured = (bitrate, duration = 10) => ({ width: 1280, height: 720, duration, fps: 25, hasAudio: false, bitrate, stats: null });

test('the ceiling is a multiple of the source bitrate with a floor', () => {
  assert.equal(plan.grainCapKbps(3_000_000), 9000);
  assert.equal(plan.grainCapKbps(10_000_000), 30000);
  assert.equal(plan.grainCapKbps(1_000_000), plan.GRAIN_CAP.floorKbps);
  assert.equal(plan.grainCapKbps(0), plan.GRAIN_CAP.floorKbps);
  assert.equal(plan.grainCapKbps(undefined), plan.GRAIN_CAP.floorKbps);
  assert.equal(plan.grainCapKbps('nonsense'), plan.GRAIN_CAP.floorKbps);
});

test('the size limit says the most a file can come to, and is null where nothing is held', () => {
  const lim = plan.sizeLimit('grain', measured(3_000_000, 10), {});
  assert.deepEqual(lim, { kbps: 9000, bufferKbps: 9000, maxBytes: 12_375_000 });
  assert.equal(plan.sizeLimit('grain', measured(3_000_000, 0), {}).maxBytes, null);
  assert.equal(plan.sizeLimit('grain', measured(3_000_000), { fullGrain: true }), null);
  assert.equal(plan.sizeLimit('grain', measured(3_000_000), { lossless: true }), null);
  assert.equal(plan.sizeLimit('none', measured(3_000_000), {}), null);
  assert.equal(plan.sizeLimit('vhs', measured(3_000_000), {}), null);
  assert.equal(plan.sizeLimit('no such look', measured(3_000_000), {}), null);
});

test('capped writes a ceiling over the quality, full writes none, lossless and other looks write none', () => {
  const args = (look, opts) => engine.buildRender({ video: '/a.mp4', look, grade: null }, measured(3_000_000), opts).args.join(' ');
  assert.match(args('grain', {}), /-crf 18 -maxrate 9000k -bufsize 9000k/);
  assert.match(args('grain', { fullGrain: false }), /-maxrate 9000k/);
  assert.doesNotMatch(args('grain', { fullGrain: true }), /maxrate|bufsize/);
  assert.match(args('grain', { fullGrain: true }), /-crf 18/);
  assert.doesNotMatch(args('grain', { lossless: true }), /maxrate|bufsize/);
  assert.match(args('grain', { lossless: true }), /-qp 0/);
  assert.doesNotMatch(args('vhs', {}), /maxrate/);
  assert.doesNotMatch(args('none', {}), /maxrate/);
});

test('probe carries the source bitrate, from the picture or else the file', { skip: !REAL, timeout: 60000 }, async () => {
  const m = await engine.probe(bins(), clip('neutral'));
  assert.ok(m.bitrate > 100000, `bitrate ${m.bitrate}`);
});

/* --- grain size: a real encode ------------------------------------------ */

test('a capped grain export stays under what was said, and full is much bigger', { skip: !REAL, timeout: 240000 }, async () => {
  // A 720p noisy source at about 3 Mbps, the shape that wrote 16 times its size.
  const src = path.join(work, 'noisy-src.mp4');
  execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=25:d=6', '-c:v', 'libx264', '-b:v', '3M', '-pix_fmt', 'yuv420p', src]);
  const m = await engine.probe(bins(), src);
  const sizes = {};
  for (const [name, opts] of [['capped', {}], ['full', { fullGrain: true }]]) {
    const out = path.join(work, `grain-${name}.mp4`);
    await engine.render(FFMPEG, jobFor(src, null, 'grain'), m, { out, ...opts });
    sizes[name] = fs.statSync(out).size;
  }
  const lim = plan.sizeLimit('grain', m, {});
  assert.ok(sizes.capped <= lim.maxBytes * 1.1, `capped wrote ${sizes.capped}, said at most ${lim.maxBytes}`);
  assert.ok(sizes.full > sizes.capped * 2.5, `full ${sizes.full} against capped ${sizes.capped}`);
  assert.ok(sizes.full > fs.statSync(src).size * 8, 'full really is the many times the source it was reported as');
  assert.ok(sizes.capped < fs.statSync(src).size * 5, `capped is ${sizes.capped / fs.statSync(src).size} times the source`);
});

/* --- grain size on the command line ------------------------------------- */

test('--full-grain lifts the cap, and the size is said before anything is written', { skip: !REAL, timeout: 120000 }, () => {
  const file = clip('neutral');
  const capped = cli([file, '--look', 'grain', '--dry-run', '--json']);
  const full = cli([file, '--look', 'grain', '--dry-run', '--json', '--full-grain']);
  const a = JSON.parse(capped.stdout.split('\n')[0]);
  const b = JSON.parse(full.stdout.split('\n')[0]);
  assert.equal(a.fullGrain, false);
  assert.ok(a.maxBitrateKbps >= plan.GRAIN_CAP.floorKbps && a.maxBytes > 0);
  assert.match(a.command.join(' '), /-maxrate/);
  assert.match(capped.stderr, /film grain is noise, so the bitrate is held to .* Mbps and the file will be at most about .* MB/);
  assert.equal(b.fullGrain, true);
  assert.equal(b.maxBytes, null);
  assert.doesNotMatch(b.command.join(' '), /-maxrate/);
  assert.doesNotMatch(full.stderr, /film grain is noise/);
  // Not said for a look that is not held, and not with --quiet.
  assert.doesNotMatch(cli([file, '--look', 'vhs', '--dry-run']).stderr, /film grain/);
  assert.doesNotMatch(cli([file, '--look', 'grain', '--dry-run', '--quiet']).stderr, /film grain/);
  const text = cli([file, '--look', 'grain', '--dry-run']);
  assert.match(text.stdout, /size    held to .* Mbps, so at most about/);
  const opt = JSON.parse(cli(['--describe']).stdout).options.find((o) => o.name === 'full-grain');
  assert.equal(opt.type, 'boolean');
});
