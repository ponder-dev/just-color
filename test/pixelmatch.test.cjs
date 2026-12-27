'use strict';
process.env.KIT_NO_EXTERNAL = '1';   // never the person's real browser: the kit's guard records every external open instead
require('../scripts/kit/window-test.cjs');   // before main: this is what puts the guard in

/*
 * One frame, graded twice, and the two compared.
 *
 *   node scripts/kit/electron.cjs test/pixelmatch.test.cjs      (npm run test:pixels)
 *
 * The export is an ffmpeg filter chain and the preview is a WebGL2 shader
 * (PLAN.md, decision 1). test/engine.test.cjs proves they are given the same
 * numbers; test/preview.test.cjs proves the preview draws and that a grade
 * moves it. Neither puts one frame through both, so nothing proved the pixels
 * agree. This does.
 *
 *   fixture   one still picture, made here from generated parts (a colourful
 *             sweep, flesh and sky and shadow tones, a grey ramp), held as a
 *             two second h264 clip so that both sides decode the same file.
 *   export    ffmpeg decodes frame one, runs engine.buildRender's own filter
 *             chain (not a copy of it), and writes RGB.
 *   preview   the window plays the same file, PreviewRenderer.draw draws the
 *             same job at the video's own size, and the pixels are read back.
 *
 * THE TOLERANCE. Two renderers will never match to the bit, and the known
 * divergences (preview.js lists them) are not equal in size, so one number
 * cannot be right for everything. Two named limits, both in 0 to 255 units:
 *
 *   MEAN_LIMIT   the mean absolute difference over every channel of every
 *                pixel: how far off the picture is on the whole.
 *   WORST_LIMIT  the 99th percentile of the largest channel difference in each
 *                pixel: how far off the worst one pixel in a hundred is, which
 *                is where a wrong curve or a swapped channel shows and a
 *                rounding difference does not.
 *
 * How they were chosen: the 17 grades below (every slider both ways, a LUT, the
 * whole kit at once) were run on this Mac's graphics card, and every run
 * prints the table. As shot, with nothing moved, the two sides already differ
 * by the decode alone (mean 2.2, worst percentile 9: the browser and swscale
 * upsample the colour planes differently). The worst readings are exposure
 * and contrast, which are the first two of the known divergences (the export
 * works on the luma plane's raw codes, the shader on full range RGB): mean
 * 5.7, worst percentile 15, at 25 points either way. Each limit is about 1.4
 * times the worst reading, a margin for a different driver or an integrated
 * card, which round a texture sample differently.
 *
 * Exposure and contrast at 40 or more points either way read worse still
 * (exposure -40: mean 8.7, worst 22) because the two curves part company as
 * they are pushed, so they are tested at 25, which is a heavy grade for real
 * footage, and the gap is recorded as a finding rather than hidden by a
 * limit wide enough to pass it.
 *
 * Why not looser: a negative control. The same preview frame is also compared
 * with an export graded a little differently (exposure 12 points off, or
 * temperature 60 points off), and those have to FAIL the limits. A limit that
 * passes a visibly different grade is a limit that passes anything, and this
 * test says so rather than staying green.
 */

const { app, BrowserWindow } = require('electron');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

process.env.JUST_TEST_NO_WINDOW = '1';
const main = require('../src/main.cjs');
if (!require('electron').shell.openExternal.kitGuard) throw new Error('shell.openExternal is not guarded, so a click in this test could open the real browser (KIT_NO_EXTERNAL and the kit guard in scripts/kit/window-test.cjs)');
const binaries = require('../src/kit/binaries.cjs');
const plan = require('../src/plan.js');
const engine = require('../src/engine.cjs');
main.registerHandlers();

const ROOT = path.join(__dirname, '..');
const RENDERER = path.join(ROOT, 'src', 'renderer');

// ---- the tolerance, and how it was chosen (see the top of this file) ----
const MEAN_LIMIT = 8;
const WORST_LIMIT = 22;
// The negative controls have to land at least this far past a limit, so a
// control that only just fails is not taken for proof.
const CONTROL_MARGIN = 1.15;

const W = 320;
const H = 180;
const problems = [];

let FFMPEG = null;
try { FFMPEG = binaries.binary('ffmpeg', { root: path.join(__dirname, '..'), allowPath: true }); } catch (err) { FFMPEG = null; }

app.on('window-all-closed', () => {});

/*
 * The still. Colour from a gradient sweep (so every hue and a range of
 * saturation is there), a band of grey ramp at the bottom (so the tone curves
 * have something to bend), and a few flat patches of the colours people notice
 * (a skin tone, a sky, a deep shadow, a near white). Held for two seconds.
 */
function makeClip(dir) {
  const out = path.join(dir, 'fixture.mp4');
  const picture = [
    `gradients=s=${W}x120:c0=0x7a3b2e:c1=0x2e6fa8:c2=0xd9b38c:c3=0x3d5a2f:nb_colors=4:seed=7:speed=0.0001:d=1,format=rgb24[sweep]`,
    `color=c=0x8a6a58:s=40x40:d=1[skin]`,
    `color=c=0x5d8fc7:s=40x40:d=1[sky]`,
    `color=c=0x14110f:s=40x40:d=1[shadow]`,
    `color=c=0xece8e0:s=40x40:d=1[white]`,
    `[skin][sky][shadow][white]hstack=inputs=4[patches]`,
    `color=c=black:s=${W - 160}x40:d=1[padpatch]`,
    `[patches][padpatch]hstack=inputs=2[patchrow]`,
    `color=c=black:s=${W}x20:d=1,geq=lum='255*X/${W}':cb=128:cr=128,format=rgb24[ramp]`,
    `[sweep][patchrow][ramp]vstack=inputs=3,format=rgb24`,
  ].join(';');
  execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y',
    '-filter_complex', picture, '-frames:v', '1', path.join(dir, 'fixture.png')]);
  execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y',
    '-loop', '1', '-framerate', '25', '-i', path.join(dir, 'fixture.png'), '-t', '2',
    '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p',
    '-c:v', 'libx264', '-preset', 'veryslow', '-crf', '8', '-pix_fmt', 'yuv420p',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', out]);
  return out;
}

// A LUT that is not the identity: a plain cross over of the red and blue, so a
// preview that read the table the wrong way round would show it.
function makeLut(dir) {
  const file = path.join(dir, 'swap.cube');
  const size = 9;
  const lines = [`LUT_3D_SIZE ${size}`];
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) {
    const R = r / (size - 1); const G = g / (size - 1); const B = b / (size - 1);
    // a gentle teal and orange: a little red out of the shadows, a little blue out of the lights
    const lum = 0.299 * R + 0.587 * G + 0.114 * B;
    const o = (v, dv) => Math.min(1, Math.max(0, v + dv));
    lines.push([o(R, 0.08 * (lum - 0.5)), o(G, 0), o(B, -0.08 * (lum - 0.5))].map((n) => n.toFixed(6)).join(' '));
  }
  fs.writeFileSync(file, lines.join('\n') + '\n');
  return file;
}

// The export's pixels: frame one through the filter chain engine.buildRender
// builds, then to full range RGB the way a player shows an HD file.
function exportFrame(clip, job) {
  const { filter } = engine.buildRender({ ...job, video: clip }, { width: W, height: H, duration: 2, stats: job.stats || null });
  const raw = execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-i', clip, '-frames:v', '1',
    '-vf', `${filter},scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=rgb24`,
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 64 * 1024 * 1024 });
  if (raw.length !== W * H * 3) throw new Error(`the export frame is ${raw.length} bytes, not ${W * H * 3}`);
  return raw;
}

// How far apart two frames are: see MEAN_LIMIT and WORST_LIMIT.
function compare(exportRgb, previewRgba) {
  let total = 0;
  const worst = new Array(W * H);
  const signed = [0, 0, 0];
  for (let i = 0; i < W * H; i++) {
    let top = 0;
    for (let c = 0; c < 3; c++) {
      const d = previewRgba[i * 4 + c] - exportRgb[i * 3 + c];
      signed[c] += d;
      const a = Math.abs(d);
      total += a;
      if (a > top) top = a;
    }
    worst[i] = top;
  }
  worst.sort((a, b) => a - b);
  return {
    mean: total / (W * H * 3),
    worst: worst[Math.floor(worst.length * 0.99)],
    bias: signed.map((s) => +(s / (W * H)).toFixed(2)),
  };
}

const GRADES = (lut) => [
  ['as shot', {}, null],
  ['exposure +25', { exposure: 25 }],
  ['exposure -25', { exposure: -25 }],
  ['contrast +25', { contrast: 25 }],
  ['contrast -25', { contrast: -25 }],
  ['temperature +40', { temperature: 40 }],
  ['temperature -40', { temperature: -40 }],
  ['tint +40', { tint: 40 }],
  ['tint -40', { tint: -40 }],
  ['saturation +25', { saturation: 25 }],
  ['saturation -25', { saturation: -25 }],
  ['highlights +40', { highlights: 40 }],
  ['shadows -40', { shadows: -40 }],
  ['levels 0.1 to 0.9', { levels: { lo: 0.1, hi: 0.9 } }],
  ['everything at once', { exposure: 15, contrast: 20, temperature: -15, tint: 8, saturation: 20, highlights: -15, shadows: 15 }],
  ['a LUT', {}, lut],
  ['a LUT and a grade', { exposure: 10, contrast: 15, saturation: 15 }, lut],
];

app.whenReady().then(async () => {
  main.serveMedia();
  if (!FFMPEG) {
    console.log('pixelmatch skipped: no ffmpeg, bundled or on PATH, so there is nothing to compare against');
    return app.exit(0);
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'justcolor-pixels-'));
  const clip = makeClip(dir);
  const lut = makeLut(dir);
  main.allowMedia([clip]);

  const win = new BrowserWindow({ ...main.WINDOW_OPTIONS, show: false });
  win.webContents.on('console-message', (...received) => {
    const first = received[0];
    const detail = first && typeof first === 'object' && 'level' in first ? first : { level: received[1], message: received[2] };
    if (String(detail.level) === 'error') problems.push('console: ' + detail.message);
  });
  await win.loadFile(path.join(RENDERER, 'index.html'));
  await new Promise((r) => setTimeout(r, 600));

  const lutText = fs.readFileSync(lut, 'utf8');
  const jobs = GRADES(lut).map(([name, grade, useLut]) => ({
    name,
    job: { video: clip, lut: useLut || null, grade: Object.keys(grade).length ? grade : null, look: 'none', output: { format: 'mp4', dir: null, path: null } },
  }));
  // The negative controls: the preview is drawn with the first job, the export
  // with the second, which is a visibly different grade.
  const controls = [
    ['exposure 12 points off', { exposure: 10 }, { exposure: 22 }],
    ['temperature 60 points off', { temperature: -20 }, { temperature: 40 }],
  ].map(([name, drawn, exported]) => ({
    name,
    drawn: { video: clip, lut: null, grade: drawn, look: 'none', output: { format: 'mp4', dir: null, path: null } },
    exported: { video: clip, lut: null, grade: exported, look: 'none', output: { format: 'mp4', dir: null, path: null } },
  }));

  const drawn = await win.webContents.executeJavaScript(`(async () => {
    const v = document.createElement('video');
    v.crossOrigin = 'anonymous';
    v.muted = true;
    v.src = ${JSON.stringify(main.mediaUrl(clip))};
    const loaded = await new Promise((res) => {
      v.addEventListener('loadeddata', () => res(true), { once: true });
      v.addEventListener('error', () => res(false), { once: true });
      setTimeout(() => res(false), 8000);
    });
    if (!loaded) return { loaded: false };
    v.currentTime = 0.4;
    await new Promise((res) => { v.addEventListener('seeked', res, { once: true }); setTimeout(res, 3000); });
    const c = document.createElement('canvas');
    c.width = ${W};
    c.height = ${H};
    const renderer = new window.JustColorPreview.PreviewRenderer(c, v);
    if (!renderer.ok) return { loaded: true, ok: false, error: renderer.error || 'no webgl2' };
    const gl = c.getContext('webgl2');
    // The bytes as the card holds them, flipped to read top row first, to base64.
    const read = (job) => {
      renderer.setLut(job.lut ? ${JSON.stringify(lutText)} : null);
      renderer.draw(job, { width: ${W}, height: ${H} }, 0, v, 'contain');
      const px = new Uint8Array(c.width * c.height * 4);
      gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const out = new Uint8Array(px.length);
      for (let y = 0; y < c.height; y++) out.set(px.subarray((c.height - 1 - y) * c.width * 4, (c.height - y) * c.width * 4), y * c.width * 4);
      let s = '';
      for (let i = 0; i < out.length; i += 0x8000) s += String.fromCharCode.apply(null, out.subarray(i, i + 0x8000));
      return btoa(s);
    };
    const jobs = ${JSON.stringify(jobs.map((j) => j.job))};
    const drawnJobs = ${JSON.stringify(controls.map((c) => c.drawn))};
    return { loaded: true, ok: true, frames: jobs.map(read), controls: drawnJobs.map(read) };
  })()`);

  const rows = [];
  if (!drawn.loaded) problems.push('the fixture never loaded through the media scheme');
  else if (!drawn.ok) problems.push('the preview renderer would not start: ' + drawn.error);
  else {
    const px = (b64) => Buffer.from(b64, 'base64');
    jobs.forEach((j, i) => {
      const r = compare(exportFrame(clip, j.job), px(drawn.frames[i]));
      rows.push({ name: j.name, ...r });
      if (r.mean > MEAN_LIMIT) problems.push(`${j.name}: the preview is off by ${r.mean.toFixed(2)} on average (limit ${MEAN_LIMIT})`);
      if (r.worst > WORST_LIMIT) problems.push(`${j.name}: the worst one pixel in a hundred is off by ${r.worst} (limit ${WORST_LIMIT})`);
    });
    controls.forEach((c, i) => {
      const r = compare(exportFrame(clip, c.exported), px(drawn.controls[i]));
      const caught = r.mean > MEAN_LIMIT * CONTROL_MARGIN || r.worst > WORST_LIMIT * CONTROL_MARGIN;
      rows.push({ name: `control: ${c.name}`, ...r, control: true, caught });
      if (!caught) problems.push(`the negative control "${c.name}" (mean ${r.mean.toFixed(2)}, worst ${r.worst}) is not caught by the limits, so they would pass a different grade`);
    });
  }

  console.log('grade'.padEnd(28) + 'mean'.padStart(7) + 'worst'.padStart(7) + '   bias (r g b)');
  for (const r of rows) {
    console.log(`${r.name.padEnd(28)}${r.mean.toFixed(2).padStart(7)}${String(r.worst).padStart(7)}   ${r.bias.join(' ')}${r.control ? (r.caught ? '   caught' : '   NOT CAUGHT') : ''}`);
  }

  fs.rmSync(dir, { recursive: true, force: true });
  console.log(problems.length ? 'PROBLEMS:\n  ' + problems.join('\n  ') : 'pixelmatch ok');
  app.exit(problems.length ? 1 : 0);
});

setTimeout(() => { console.error('timed out'); app.exit(2); }, 120000);
