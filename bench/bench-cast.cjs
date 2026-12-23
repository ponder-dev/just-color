#!/usr/bin/env node
'use strict';

/*
 * How well does src/cast.js find a colour cast, and how much does it change a
 * picture that has none?
 *
 *   node bench/bench-cast.cjs [--limit N] [--tau 0.1] [--jobs 2] [--no-dataset]
 *
 * Run by hand: it downloads about 200 MB once (see fetch.cjs) and takes about
 * ten minutes with two jobs; --jobs 8 on an idle machine is much quicker. Each
 * dataset picture is balanced with its ground truth, rendered to 8-bit sRGB
 * 256 wide, then given known casts. Both the estimator and the temperature
 * slider of 1.0.4 are asked to undo them.
 *
 *   recovery       degrees between the cast and the one the answer assumes
 *   reproduction   degrees from grey of a white surface after the correction
 *   do no harm     degrees a balanced picture is moved
 *
 * The dataset is in two fixed halves by file name. The constants in cast.js
 * were set on the fitting half alone; the held-out half and the photographs
 * only score them. A full run is compared with expected.json, and
 * --write-expected records it there.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const lib = require('./lib.cjs');
const data = require('./fetch.cjs');

const TAUS = [0.05, 0.1, 0.2, 0.28, 0.36, 0.44, 0.52, 0.65, 0.8, 1.2];
const WIDTH = 256;
const EXPECTED = path.join(__dirname, 'expected.json');

/** Which half a dataset picture is in: 0 fitting, 1 held out. */
const halfOf = (file) => crypto.createHash('sha1').update(path.basename(file)).digest()[0] & 1;

// Four fixed places in a picture, as shares of its width and height.
const CLOSE_UPS = [[0.1, 0.1], [0.62, 0.15], [0.2, 0.65], [0.65, 0.6]];

/** A quarter of the picture's width and height, brought back up to 256 wide. */
function closeUp(frame, [fx, fy]) {
  const cw = frame.width >> 2;
  const ch = frame.height >> 2;
  const x0 = Math.floor(fx * frame.width);
  const y0 = Math.floor(fy * frame.height);
  const height = Math.round((ch * WIDTH) / cw);
  const rgb = new Uint8Array(WIDTH * height * 3);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const u = Math.min(cw - 1.001, Math.max(0, ((x + 0.5) * cw) / WIDTH - 0.5));
      const v = Math.min(ch - 1.001, Math.max(0, ((y + 0.5) * ch) / height - 0.5));
      const i = Math.floor(u);
      const j = Math.floor(v);
      const a = u - i;
      const b = v - j;
      for (let c = 0; c < 3; c += 1) {
        const at = (xx, yy) => frame.rgb[((y0 + yy) * frame.width + x0 + xx) * 3 + c];
        rgb[(y * WIDTH + x) * 3 + c] = Math.round((at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b)
          + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b);
      }
    }
  }
  return { width: WIDTH, height, rgb };
}

/** The fitted constants as cast.js has them, by name. */
function constants() {
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'cast.js'), 'utf8');
  const block = source.slice(source.indexOf('// Set on one fixed half'), source.indexOf('// From the papers.'));
  return Object.fromEntries([...block.matchAll(/^const (\w+) = ([0-9.]+);/gm)].map((m) => [m[1], Number(m[2])]));
}

/* A dataset picture as camera RGB with the light divided out, 256 wide, with
   the masked chart and clipped patches filled from their surroundings. */
function balancedCamera(item) {
  const src = data.readPng16(item.file);
  const width = Math.min(WIDTH, src.width);
  const height = Math.round((src.height * width) / src.width);
  const sum = new Float64Array(width * height * 3);
  const share = new Float64Array(width * height);
  const sx = src.width / width;
  const sy = src.height / height;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      for (let v = Math.floor(y * sy); v < Math.ceil((y + 1) * sy) && v < src.height; v += 1) {
        const ky = Math.min(v + 1, (y + 1) * sy) - Math.max(v, y * sy);
        for (let u = Math.floor(x * sx); u < Math.ceil((x + 1) * sx) && u < src.width; u += 1) {
          const k = ky * (Math.min(u + 1, (x + 1) * sx) - Math.max(u, x * sx));
          const o = (v * src.width + u) * 3;
          const [r, g, b] = [src.pixels[o], src.pixels[o + 1], src.pixels[o + 2]];
          if (k <= 0 || !(r || g || b)) continue;
          sum[i * 3] += k * r;
          sum[i * 3 + 1] += k * g;
          sum[i * 3 + 2] += k * b;
          share[i] += k;
        }
      }
    }
  }
  const out = new Float64Array(sum.length);
  let empty = [];
  for (let i = 0; i < share.length; i += 1) {
    if (share[i] > 0.05) {
      for (let c = 0; c < 3; c += 1) out[i * 3 + c] = sum[i * 3 + c] / share[i] / 65535 / (item.light[c] / item.light[1]);
    } else empty.push(i);
  }
  const filled = Uint8Array.from(share, (s) => (s > 0.05 ? 1 : 0));
  while (empty.length && empty.length < width * height) {
    const found = [];
    const still = [];
    for (const i of empty) {
      const x = i % width;
      const near = [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width].filter((j) => j >= 0 && j < filled.length && filled[j]);
      if (!near.length) { still.push(i); continue; }
      for (let c = 0; c < 3; c += 1) out[i * 3 + c] = near.reduce((a, j) => a + out[j * 3 + c], 0) / near.length;
      found.push(i);
    }
    for (const i of found) filled[i] = 1;
    empty = still;
  }
  return { width, height, values: out };
}

/** Camera values to linear sRGB through the camera's matrix. */
function toLinear(cam, ccm, gains = [1, 1, 1]) {
  const out = new Float64Array(cam.length);
  for (let i = 0; i < cam.length; i += 3) {
    const r = cam[i] * gains[0];
    const g = cam[i + 1] * gains[1];
    const b = cam[i + 2] * gains[2];
    for (let c = 0; c < 3; c += 1) out[i + c] = Math.max(0, ccm[c * 3] * r + ccm[c * 3 + 1] * g + ccm[c * 3 + 2] * b);
  }
  return out;
}

/** The exposure a camera would choose: the 98th percentile of luma at 0.75. */
function exposure(linear) {
  const l = new Float64Array(linear.length / 3);
  for (let i = 0; i < l.length; i += 1) l[i] = lib.luma(linear[i * 3], linear[i * 3 + 1], linear[i * 3 + 2]);
  l.sort();
  return 0.75 / Math.max(1e-6, l[Math.floor(l.length * 0.98)]);
}

function render(width, height, linear, gain, light = [1, 1, 1]) {
  const rgb = new Uint8Array(linear.length);
  for (let i = 0; i < linear.length; i += 3) {
    for (let c = 0; c < 3; c += 1) rgb[i + c] = lib.to8(linear[i + c] * gain * light[c]);
  }
  return { width, height, rgb };
}

function ask(cast, frame, taus) {
  let first = null;
  // As the app does it: the cast is read off the frame as the levels leave it.
  const read = [cast.estimateFrame(lib.asFitted(frame))];
  const gains = taus.map((tau) => {
    const got = cast.castFrom(read, { tau });
    if (!first) first = got;
    return { gains: got.gains, w: got.w, sliders: cast.toSliders(got.gains) };
  });
  const stats = lib.videoStats(frame.rgb);
  return {
    taus: gains,
    raw: first.raw,
    sigma: first.sigma,
    fully: lib.temperature104(stats, 'fully'),
    gently: lib.temperature104(stats, 'gently'),
  };
}

function work() {
  const cast = require('../src/cast.js');
  const { jobs, taus } = workerData;
  for (const job of jobs) {
    if (job.kind === 'harm') {
      const linear = Float64Array.from(job.frame.rgb, (v) => lib.srgbDecode(v / 255));
      const frame = render(job.frame.width, job.frame.height, linear, 1);
      parentPort.postMessage({ job: job.name, kind: 'harm', casts: [{ name: 'none', light: [1, 1, 1], ...ask(cast, frame, taus) }] });
      continue;
    }
    const cam = balancedCamera(job.item);
    const base = toLinear(cam.values, job.item.ccm);
    const gain = exposure(base);
    const casts = [{ name: 'none', light: [1, 1, 1] }, ...lib.CASTS].map((c) => ({
      name: c.name, light: c.light, ...ask(cast, render(cam.width, cam.height, base, gain, c.light), taus),
    }));
    // The light the scene really had, as a camera fixed on daylight saw it.
    const balanced = render(cam.width, cam.height, base, gain);
    const near = CLOSE_UPS.map((place) => ask(cast, closeUp(balanced, place), taus));
    const real = job.item.light.map((v, c) => (v / job.item.light[1]) / job.item.daylight[c]);
    const white = toLinear(Float64Array.from(real), job.item.ccm);
    const light = [white[0] / white[1], 1, white[2] / white[1]];
    const lit = toLinear(cam.values, job.item.ccm, real);
    casts.push({ name: 'as lit', light, ...ask(cast, render(cam.width, cam.height, lit, exposure(lit)), taus) });
    parentPort.postMessage({ job: job.item.file, kind: 'set', half: halfOf(job.item.file), casts, near: near.map((n) => ({ ...n, light: [1, 1, 1] })) });
  }
}

// ---------- the report ----------

const f2 = (v) => v.toFixed(2);
const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');

function methods(cast, at) {
  return [
    [`new, tau ${TAUS_USED[at]}`, (c) => c.taus[at].gains],
    ['new, as the sliders give it', (c) => lib.sliderGains(Math.round(c.taus[at].sliders.temperature), Math.round(c.taus[at].sliders.tint))],
    ['new, before shrinking', (c) => c.raw],
    ['1.0.4 fully', (c) => lib.sliderGains(c.fully)],
    ['1.0.4 gently', (c) => lib.sliderGains(c.gently)],
    ['1.0.4 fully, gains read as linear', (c) => lib.sliderGains(c.fully, 0, 1)],
    ['nothing done', () => [1, 1, 1]],
  ];
}

const recovery = (c, g) => lib.angle(c.light, g.map((v) => 1 / v));
const reproduction = (c, g) => lib.angle(c.light.map((v, i) => v * g[i]), [1, 1, 1]);
const harm = (c, g) => lib.angle(g, [1, 1, 1]);

let TAUS_USED = TAUS;

async function main() {
  const cast = require('../src/cast.js');
  const arg = (name) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? process.argv[i + 1] : null;
  };
  const chosen = Number(arg('--tau') || cast.TAU);
  TAUS_USED = [...new Set([...TAUS, chosen])].sort((a, b) => a - b);
  const at = TAUS_USED.indexOf(chosen);

  const jobs = [];
  if (!process.argv.includes('--no-dataset')) {
    const set = await data.fetchGehlerShi(Number(arg('--limit')) || undefined);
    // "Daylight" for each camera: the middle of the lights it recorded.
    for (const camera of new Set(set.map((s) => s.camera))) {
      const own = set.filter((s) => s.camera === camera);
      const daylight = [0, 1, 2].map((c) => lib.median(own.map((s) => s.light[c] / s.light[1])));
      for (const s of own) s.daylight = daylight;
    }
    for (const item of set) jobs.push({ kind: 'set', item });
  }
  const harmSet = await data.fetchHarmSet();
  for (const h of harmSet) jobs.push({ kind: 'harm', name: h.name, frame: lib.readFrame(h.path) });

  // Two at a time unless asked: this is heavy and the machine has other work.
  const width = Math.max(1, Math.min(jobs.length, Number(arg('--jobs')) || 2));
  const results = [];
  await Promise.all(Array.from({ length: width }, (_, k) => new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: { jobs: jobs.filter((_, i) => i % width === k), taus: TAUS_USED } });
    worker.on('message', (m) => {
      results.push(m);
      if (results.length % 50 === 0) process.stderr.write(`${results.length} of ${jobs.length}\n`);
    });
    worker.on('error', reject);
    worker.on('exit', (code) => (code ? reject(new Error(`a worker stopped with ${code}`)) : resolve()));
  })));
  results.sort((a, b) => (a.job < b.job ? -1 : 1));
  fs.mkdirSync(data.CACHE, { recursive: true });
  fs.writeFileSync(path.join(data.CACHE, 'last-run.json'), JSON.stringify({ taus: TAUS_USED, results }));

  const set = results.filter((r) => r.kind === 'set');
  const harms = results.filter((r) => r.kind === 'harm');
  const added = set.flatMap((r) => r.casts.filter((c) => c.name !== 'none' && c.name !== 'as lit'));
  const lit = set.map((r) => r.casts.find((c) => c.name === 'as lit'));
  const none = set.map((r) => r.casts.find((c) => c.name === 'none'));
  const own = harms.map((r) => r.casts[0]);
  const trio = (list, measure, g) => { const s = lib.summary(list.map((c) => measure(c, g(c)))); return [s.mean, s.median, s.worst].map(f2); };
  const within = (list, g) => `${Math.round((100 * list.filter((c) => harm(c, g(c)) <= 1).length) / list.length)}%`;

  console.log(`${set.length} dataset pictures, ${lib.CASTS.length} added casts each, ${harms.length} do-no-harm photographs, TAU ${chosen} (cast.js has ${cast.TAU})`);
  if (set.length) {
    for (const [title, list] of [['Added casts', added], ['The scene\'s own light, camera on daylight', lit]]) {
      console.log(`\n### ${title}\n`);
      console.log(table(['method', 'recovery mean', 'median', 'worst 25%', 'reproduction mean', 'median', 'worst 25%'],
        methods(cast, at).map(([name, g]) => [name, ...trio(list, recovery, g), ...trio(list, reproduction, g)])));
    }
    console.log('\n### Recovery median by cast\n');
    console.log(table(['cast', 'new', '1.0.4 fully', 'nothing done'], lib.CASTS.map(({ name }) => {
      const list = added.filter((c) => c.name === name);
      const m = methods(cast, at);
      return [name, ...[m[0], m[3], m[6]].map(([, g]) => f2(lib.median(list.map((c) => recovery(c, g(c))))))];
    })));
  }
  console.log('\n### Do no harm\n');
  const groups = [['dataset, balanced', none], ['photographs', own]].filter(([, l]) => l.length);
  console.log(table(['method', ...groups.flatMap(([n]) => [`${n}: median`, 'worst 25%', 'within 1 degree'])],
    methods(cast, at).slice(0, 6).map(([name, g]) => [name, ...groups.flatMap(([, list]) => {
      const s = lib.summary(list.map((c) => harm(c, g(c))));
      return [f2(s.median), f2(s.worst), within(list, g)];
    })])));
  console.log('\n### Each photograph\n');
  console.log(table(['photograph', 'new', 'sigma', 'w', 'raw moves', '1.0.4 fully'], harms.map((r) => {
    const c = r.casts[0];
    return [r.job, f2(harm(c, c.taus[at].gains)), f2(c.sigma), f2(c.taus[at].w), f2(harm(c, c.raw)), f2(harm(c, lib.sliderGains(c.fully)))];
  })));
  // Held out: what the constants do on pictures they were not set on.
  const sliderMethod = methods(cast, at)[1][1];
  const measured = {};
  for (const [half, name] of [[0, 'fitting half'], [1, 'held out half']]) {
    const part = set.filter((r) => r.half === half);
    if (!part.length) continue;
    const casts = part.flatMap((r) => r.casts.filter((c) => c.name !== 'none' && c.name !== 'as lit'));
    const lists = {
      'added casts': [casts, recovery],
      'own light': [part.map((r) => r.casts.find((c) => c.name === 'as lit')), recovery],
      'balanced pictures': [part.map((r) => r.casts.find((c) => c.name === 'none')), harm],
      'close-ups': [part.flatMap((r) => r.near), harm],
    };
    measured[name] = { pictures: part.length };
    for (const [what, [list, measure]] of Object.entries(lists)) {
      measured[name][what] = { new: trio(list, measure, sliderMethod), '1.0.4 fully': trio(list, measure, (c) => lib.sliderGains(c.fully)) };
    }
  }
  if (own.length) measured.photographs = { pictures: own.length, harm: { new: trio(own, harm, sliderMethod), '1.0.4 fully': trio(own, harm, (c) => lib.sliderGains(c.fully)) } };
  console.log('\n### Fitting half and held out, as the sliders give it (mean / median / worst 25%)\n');
  console.log(table(['pictures', 'measure', 'new', '1.0.4 fully'], Object.entries(measured).flatMap(([name, group]) => Object.entries(group)
    .filter(([what]) => what !== 'pictures')
    .map(([what, v]) => [`${name} (${group.pictures})`, what, v.new.join(' / '), v['1.0.4 fully'].join(' / ')]))));

  if (set.length && !arg('--limit') && !arg('--tau')) {
    const names = set.map((r) => path.basename(r.job)).sort();
    const record = {
      about: 'What bench-cast.cjs gives for these constants of src/cast.js. Written by --write-expected.',
      split: { rule: 'first byte of the SHA-1 of the file name, even is the fitting half', names: crypto.createHash('sha1').update(names.join('\n')).digest('hex') },
      constants: constants(),
      code: lib.measuringHash(),
      figures: measured,
    };
    if (process.argv.includes('--write-expected')) {
      fs.writeFileSync(EXPECTED, `${JSON.stringify(record, null, 2)}\n`);
      console.log('\nWritten to bench/expected.json.');
    } else {
      const same = fs.existsSync(EXPECTED) && JSON.stringify(JSON.parse(fs.readFileSync(EXPECTED, 'utf8'))) === JSON.stringify(record);
      console.log(same ? '\nAs bench/expected.json has it.' : '\nThis is NOT what bench/expected.json has. If the change is meant, run again with --write-expected.');
    }
  }

  console.log('\n### TAU, on the fitting half\n');
  const fitting = set.filter((r) => r.half === 0);
  const lists = [['added casts', fitting.flatMap((r) => r.casts.filter((c) => c.name !== 'none' && c.name !== 'as lit'))]].filter(([, l]) => l.length);
  groups.length = 0;
  if (fitting.length) groups.push(['balanced', fitting.map((r) => r.casts.find((c) => c.name === 'none'))], ['close-ups', fitting.flatMap((r) => r.near)]);
  console.log(table(['tau', ...lists.flatMap(([n]) => [`${n}: mean`, 'median', 'worst 25%']), ...groups.flatMap(([n]) => [`harm, ${n}: median`, 'worst 25%', 'within 1'])],
    TAUS_USED.map((tau, i) => {
      const g = (c) => c.taus[i].gains;
      return [tau,
        ...lists.flatMap(([, l]) => trio(l, recovery, g)),
        ...groups.flatMap(([, l]) => { const s = lib.summary(l.map((c) => harm(c, g(c)))); return [f2(s.median), f2(s.worst), within(l, g)]; })];
    })));
}

if (isMainThread) main().catch((err) => { console.error(err.message); process.exitCode = 1; });
else work();
