'use strict';

/*
 * The open choices (SWITCHES.md), each side of each one.
 *
 *   cast strength   plan.autoGrade, a measured clip, and --cast
 *   grain size      engine.buildRender, a real encode, and --full-grain
 *   lossless        the constant is covered in test/switches-window.test.cjs,
 *                   which flips it in a real window
 *
 * The clips are generated here (neutral pictures through a channel mixer),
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
const cast = require('../src/cast.js');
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

// A neutral picture with some range, tagged as BT.709, and the same pushed to orange.
const NEUTRAL = 'gradients=s=640x360:r=25:d=3:speed=0.02:nb_colors=5:c0=0x181818:c1=0xe8e8e8:c2=0x606060:c3=0xa0a0a0:c4=0x303030:seed=3,format=gray,format=gbrp';
const CLIPS = {
  neutral: 'colorchannelmixer=1:0:0:0:0:1:0:0:0:0:1',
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

/*
 * Tiles of many colours, with black and white among them, as a furnished room
 * has: the colour of its light can be read, which a grey ramp's cannot.
 */
function room(name, filters = 'null', pixFmt = 'yuv420p') {
  if (made[name]) return made[name];
  const width = 320;
  const height = 180;
  const rgb = Buffer.alloc(width * height * 3);
  let seed = 7;
  const next = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  for (let ty = 0; ty < height; ty += 12) {
    for (let tx = 0; tx < width; tx += 16) {
      const kind = next();
      const level = 40 + 190 * next();
      const colour = [0, 1, 2].map(() => level * (0.55 + 0.45 * next()));
      const tile = kind < 0.04 ? [0, 0, 0] : kind < 0.08 ? [255, 255, 255] : colour;
      for (let y = ty; y < Math.min(height, ty + 12); y += 1) {
        for (let x = tx; x < Math.min(width, tx + 16); x += 1) rgb.set(tile.map(Math.round), (y * width + x) * 3);
      }
    }
  }
  const file = path.join(work, `${name}.mp4`);
  const made1 = spawnSync(FFMPEG, ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${width}x${height}`, '-r', '1', '-i', '-',
    '-vf', `loop=loop=74:size=1,setpts=N/25/TB,${filters},scale=out_color_matrix=bt709,format=${pixFmt}`, '-r', '25',
    '-c:v', 'libx264', '-crf', '12', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', file], { input: rgb });
  assert.equal(made1.status, 0, String(made1.stderr));
  made[name] = file;
  return file;
}
const ORANGE = 'colorchannelmixer=rr=1.0:gg=0.82:bb=0.58';
const fit = async (file, options = {}) => (await engine.probe(bins(), file, { cast: true, ...options }));

/* --- the defaults ------------------------------------------------------- */

test('the defaults are the owner\'s: full correction, capped grain, the lossless control shown', () => {
  assert.equal(switches.castStrength, 'gently');
  assert.equal(switches.grainSize, 'capped');
  assert.equal(switches.windowLossless, true);
  assert.ok(plan.CAST_STRENGTHS.includes(switches.castStrength));
  assert.ok(plan.GRAIN_SIZES.includes(switches.grainSize));
});

/* --- cast strength: the sliders follow the estimate ---------------------- */

const STATS = { ymin: 20, ylow: 40, yavg: 110, yhigh: 200, ymax: 220, uavg: 108, vavg: 146, satavg: 30 };
const CAST = { sliders: { fully: { temperature: -40, tint: 6 }, gently: { temperature: -21, tint: 3 } } };

test('the automatic grade takes temperature and tint from the estimate, at the chosen strength', () => {
  for (const strength of plan.CAST_STRENGTHS) {
    const g = plan.autoGrade(STATS, { strength, cast: CAST });
    assert.deepEqual({ temperature: g.temperature, tint: g.tint }, CAST.sliders[strength]);
  }
  assert.deepEqual(plan.autoGrade(STATS, { cast: CAST }), plan.autoGrade(STATS, { strength: 'gently', cast: CAST }));
});

test('with no estimate the colour is left as shot, and the refusals stand', () => {
  for (const cast of [null, undefined]) {
    const g = plan.autoGrade(STATS, { strength: 'fully', cast });
    assert.equal(g.temperature, 0);
    assert.equal(g.tint, 0);
  }
  const black = { ymin: 16, ylow: 17, yavg: 18, yhigh: 22, ymax: 30, uavg: 100, vavg: 160, satavg: 2 };
  assert.deepEqual(plan.autoGrade(black, { strength: 'fully', cast: CAST }), plan.DEFAULT_GRADE);
  assert.deepEqual(plan.autoGrade(null, { strength: 'fully', cast: CAST }), plan.DEFAULT_GRADE);
});

test('measuring a clip gives the estimate with both strengths, gently being half the correction', { skip: !REAL, timeout: 120000 }, async () => {
  const file = room('orange', ORANGE);
  const m = await fit(file);
  assert.ok(m.cast.pixels > 0, 'no picture was read');
  for (const [name, gains] of [['fully', m.cast.gains], ['gently', m.cast.gains.map(Math.sqrt)]]) {
    const want = cast.toSliders(gains);
    for (const k of ['temperature', 'tint']) assert.equal(m.cast.sliders[name][k], Math.round(want[k]) || 0, `${name} ${k}`);
  }
  const { fully, gently } = m.cast.sliders;
  assert.ok(fully.temperature < -25, `a strong orange reads ${fully.temperature}`);
  assert.ok(gently.temperature < -8 && gently.temperature > fully.temperature + 8, `${gently.temperature} against ${fully.temperature}`);
  assert.ok(Math.abs((await fit(room('plain'))).cast.sliders.fully.temperature) <= 6, 'the same room in white light');
  const alone = await engine.probe(FFPROBE, file, { cast: true });
  assert.equal(alone.cast, null, 'ffprobe alone reads no picture');
});

test('the colour is read only when a fit will use it', { skip: !REAL, timeout: 60000 }, async () => {
  const m = await engine.probe(bins(), room('orange', ORANGE));
  assert.equal(m.cast, null);
  assert.ok(m.stats.ylow != null, 'the levels are still measured');
});

test('the cast is read off the picture as the levels will leave it', { skip: !REAL, timeout: 120000 }, async () => {
  // The same orange room with its blacks lifted and its whites dulled.
  const lifted = await fit(room('lifted', `${ORANGE},lutrgb=r=val*0.5+64:g=val*0.5+64:b=val*0.5+64`));
  const full = await fit(room('orange', ORANGE));
  assert.ok(plan.fitLevels(lifted.stats), 'the fit stretches it');
  const a = lifted.cast.sliders.fully.temperature;
  const b = full.cast.sliders.fully.temperature;
  assert.ok(Math.abs(a - b) <= 8, `lifted ${a}, not lifted ${b}`);
});

test('with a LUT the cast is the one in the picture the LUT makes', { skip: !REAL, timeout: 120000 }, async () => {
  // A LUT that warms: red kept, green and blue taken down.
  const cube = path.join(work, 'warm.cube');
  const rows = ['LUT_3D_SIZE 2'];
  for (const b of [0, 1]) for (const g of [0, 1]) for (const r of [0, 1]) rows.push(`${r} ${g * 0.82} ${b * 0.58}`);
  fs.writeFileSync(cube, `${rows.join('\n')}\n`);
  const file = room('plain');
  const without = (await fit(file)).cast.sliders.fully.temperature;
  const through = (await fit(file, { lut: cube })).cast.sliders.fully.temperature;
  assert.ok(through < without - 25, `through the LUT ${through}, without ${without}`);
});

test('a 10 bit clip is measured and fitted as the 8 bit one is', { skip: !REAL, timeout: 120000 }, async () => {
  const eight = await fit(room('orange', ORANGE));
  const ten = await fit(room('orange10', ORANGE, 'yuv420p10le'));
  assert.ok(ten.cast.pixels > 0);
  assert.ok(Math.abs(ten.stats.ylow - eight.stats.ylow) <= 3, `black reads ${ten.stats.ylow} against ${eight.stats.ylow}`);
  // 3 apart on the Mac and on Linux; the conversion to 8 bit dithers a little
  // differently on other processors, so the limit scales with the reading.
  const near = Math.max(4, Math.abs(eight.cast.sliders.fully.temperature) * 0.1);
  assert.ok(Math.abs(ten.cast.sliders.fully.temperature - eight.cast.sliders.fully.temperature) <= near, `10 bit ${ten.cast.sliders.fully.temperature} (tint ${ten.cast.sliders.fully.tint}), 8 bit ${eight.cast.sliders.fully.temperature} (tint ${eight.cast.sliders.fully.tint})`);
});

/* --- cast strength on the command line ---------------------------------- */

const cli = (args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
const dry = (file, extra) => {
  const r = cli([file, '--auto', '--dry-run', '--json', ...extra]);
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout.split('\n')[0]);
};

test('--cast picks the side, the default is the constant, and a wrong word is refused', { skip: !REAL, timeout: 120000 }, () => {
  const file = room('orange', ORANGE);
  const none = dry(file, []);
  const fully = dry(file, ['--cast', 'fully']);
  const gently = dry(file, ['--cast', 'gently']);
  assert.deepEqual(none.grade, { fully, gently }[switches.castStrength].grade, `no flag is the default, ${switches.castStrength}`);
  assert.deepEqual(none.grade, gently.grade, 'the default is gently (decided 2026-12-23)');
  for (const [name, out] of [['fully', fully], ['gently', gently]]) {
    assert.deepEqual({ temperature: out.grade.temperature, tint: out.grade.tint }, out.measurements.cast.sliders[name]);
  }
  assert.ok(fully.grade.temperature < gently.grade.temperature - 8);
  assert.equal(JSON.parse(cli([file, '--dry-run', '--json']).stdout.split('\n')[0]).measurements.cast, null);
  const bad = cli([file, '--auto', '--dry-run', '--cast', 'loudly']);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--cast loudly: pick one of fully, gently/);
  const described = JSON.parse(cli(['--describe']).stdout);
  const opt = described.options.find((o) => o.name === 'cast');
  assert.equal(opt.default, switches.castStrength);
  assert.deepEqual(opt.values, plan.CAST_STRENGTHS);
});

test('the dry run speaks of the light only as far as the sliders carry it', { skip: !REAL, timeout: 120000 }, () => {
  const file = room('orange', ORANGE);
  const light = (args) => (cli([file, '--dry-run', ...args]).stdout.match(/^ *light:.*$/m) || [''])[0];
  assert.match(light(['--auto']), /colour correction weighted \d+%$/);
  assert.equal(light([]), '');
  assert.equal(light(['--temperature', '10']), '');
  assert.equal(light(['--auto', '--temperature', '10', '--tint', '0']), '');
  assert.match(light(['--auto', '--temperature', '10']), /applied to tint only \(temperature was set by hand\)$/);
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
