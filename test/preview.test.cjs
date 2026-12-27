'use strict';
process.env.KIT_NO_EXTERNAL = '1';   // never the person's real browser: the kit's guard records every external open instead
require('../scripts/kit/window-test.cjs');   // before main: this is what puts the guard in

/*
 * The preview, drawn on a real graphics card, with real pixels read back.
 *
 *   env -u ELECTRON_RUN_AS_NODE electron test/preview.test.cjs
 *
 * This exists because of one bug, and the bug is the reason it will keep
 * existing.
 *
 * The preview is a WebGL2 shader sampling a <video>, and the video plays
 * through a scheme of this app's own while the page is loaded from disk. Those
 * are different origins. Chromium will play such a video perfectly happily and
 * then refuse to let WebGL read a frame out of it, and the refusal arrives as
 * an exception inside the draw loop, where it is caught and the frame skipped,
 * because a video element between frames genuinely has nothing to upload and
 * skipping is the right answer to that. So the preview was a black rectangle,
 * every frame, for ever, with no error anywhere.
 *
 * Nothing else in three layers of tests could see it. The arithmetic tests do
 * not render. The window test boots the page, checks the bridge, the policy,
 * the palette and the footer, and never loads a video. The command line does
 * not go near a graphics card. Every one of them passed.
 *
 * So this layer reads pixels. Its first and most important assertion is simply
 * that the picture is not black.
 *
 * It is a separate file from test/window.test.cjs on purpose. That one is the
 * shared conformance test for every tool in this family and should stay
 * identical between them; this one is about the thing only this tool has.
 */

const { app, BrowserWindow } = require('electron');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

// Set before main is required, so main registers its handlers but leaves the
// window to this test.
process.env.JUST_TEST_NO_WINDOW = '1';
const main = require('../src/main.cjs');
if (!require('electron').shell.openExternal.kitGuard) throw new Error('shell.openExternal is not guarded, so a click in this test could open the real browser (KIT_NO_EXTERNAL and the kit guard in scripts/kit/window-test.cjs)');
const binaries = require('../src/kit/binaries.cjs');
main.registerHandlers();

const ROOT = path.join(__dirname, '..');
const RENDERER = path.join(ROOT, 'src', 'renderer');
const problems = [];

let FFMPEG = null;
try {
  FFMPEG = binaries.binary('ffmpeg', { root: path.join(__dirname, '..'), allowPath: true });
} catch (err) {
  FFMPEG = null;
}

app.on('window-all-closed', () => {});

/*
 * Deliberately flat, dark and slightly warm, which is what this tool is for.
 * A bright, fully saturated test pattern would still prove the picture is not
 * black, but a grade on it has almost nothing to do.
 */
function makeClip(dir) {
  const out = path.join(dir, 'flat.mp4');
  execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25', '-t', '2',
    '-vf', 'eq=contrast=0.32:brightness=-0.14:saturation=0.28',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', out]);
  return out;
}

app.whenReady().then(async () => {
  main.serveMedia();

  if (!FFMPEG) {
    console.log('preview skipped: no ffmpeg, bundled or on PATH, so there is nothing to draw');
    return app.exit(0);
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'justcolor-preview-'));
  const clip = makeClip(dir);
  main.allowMedia([clip]);

  /*
   * A real window rather than an offscreen one, and no
   * disableHardwareAcceleration. The point of this test is the graphics card,
   * so taking it away would leave the test passing against something the app
   * never runs on.
   */
  const win = new BrowserWindow({ ...main.WINDOW_OPTIONS, show: false });
  win.webContents.on('console-message', (...received) => {
    const first = received[0];
    const detail = first && typeof first === 'object' && 'level' in first
      ? first
      : { level: received[1], message: received[2] };
    if (String(detail.level) === 'error') problems.push('console: ' + detail.message);
  });
  win.webContents.on('preload-error', (_e, file, err) => problems.push(`preload ${file}: ${err.message}`));

  await win.loadFile(path.join(RENDERER, 'index.html'));
  await new Promise((r) => setTimeout(r, 600));

  // Half of the fix for the cross-origin bug lives in main and half in the
  // page, and either alone does nothing, so both are checked here rather than
  // trusting that whoever touches one remembers the other.
  const served = await win.webContents.session.fetch(main.mediaUrl(clip));
  if (served.headers.get('access-control-allow-origin') !== '*') {
    problems.push('the media handler does not send Access-Control-Allow-Origin, so WebGL cannot read the video');
  }

  const shot = await win.webContents.executeJavaScript(`(async () => {
    const el = document.getElementById('video');
    const crossorigin = el.getAttribute('crossorigin');

    const v = document.createElement('video');
    // Set before src, which is the only order that has any effect, and taken
    // off the real element so this cannot pass while the app's own video is
    // missing it.
    v.crossOrigin = crossorigin;
    v.muted = true;
    v.src = ${JSON.stringify(main.mediaUrl(clip))};
    const loaded = await new Promise((res) => {
      v.addEventListener('loadeddata', () => res(true), { once: true });
      v.addEventListener('error', () => res(false), { once: true });
      setTimeout(() => res(false), 8000);
    });
    if (!loaded) return { crossorigin, loaded: false };
    v.currentTime = 1;
    await new Promise((res) => {
      v.addEventListener('seeked', res, { once: true });
      setTimeout(res, 3000);
    });

    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 90;
    const renderer = new window.JustColorPreview.PreviewRenderer(c, v);
    if (!renderer.ok) return { crossorigin, loaded: true, ok: false, error: renderer.error || 'no webgl2' };

    const gl = c.getContext('webgl2');
    const mean = () => {
      const px = new Uint8Array(c.width * c.height * 4);
      gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let r = 0, g = 0, b = 0;
      for (let i = 0; i < px.length; i += 4) { r += px[i]; g += px[i + 1]; b += px[i + 2]; }
      const n = px.length / 4;
      return [+(r / n).toFixed(2), +(g / n).toFixed(2), +(b / n).toFixed(2)];
    };

    const output = { format: 'mp4', dir: null, path: null };
    const base = { video: 'clip.mp4', lut: null, look: 'none', output };

    renderer.draw({ ...base, grade: null }, {}, 0, v, 'contain');
    const asShot = mean();

    renderer.draw({ ...base, grade: { exposure: 60, contrast: 30, saturation: 50 } }, {}, 0, v, 'contain');
    const graded = mean();

    renderer.draw({ ...base, grade: null, look: 'vhs' }, {}, 0.5, v, 'contain');
    const vhs = mean();

    // A cube whose every entry is mid grey. Whatever goes in, mid grey comes
    // out, so this is the whole 3D texture path in one reading: the parser,
    // the eight bit upload, the sampler and the half texel inset.
    const flat = renderer.setLut('LUT_3D_SIZE 2\\n' + Array.from({ length: 8 }, () => '0.5 0.5 0.5').join('\\n'));
    renderer.draw({ ...base, grade: null, lut: 'flat.cube' }, {}, 0, v, 'contain');
    const throughLut = mean();

    // And a cube that is nonsense, which must be refused rather than half read.
    const refused = renderer.setLut('LUT_3D_SIZE 8\\n0.1 0.1 0.1');
    renderer.setLut(null);

    return { crossorigin, loaded: true, ok: true, asShot, graded, vhs, flat, throughLut, refused };
  })()`);

  /* --- what the readings have to say -------------------------------------- */

  if (shot.crossorigin !== 'anonymous') {
    problems.push('the video element has no crossorigin attribute, so WebGL cannot read a frame out of it and the preview will be black');
  }
  if (!shot.loaded) {
    problems.push('the video never loaded through the media scheme, so nothing could be drawn');
  } else if (!shot.ok) {
    problems.push('the preview renderer would not start: ' + shot.error);
  } else {
    const bright = (c) => (c[0] + c[1] + c[2]) / 3;

    // The one that would have caught the cross-origin bug. Everything below is
    // detail; this is the test.
    if (bright(shot.asShot) < 5) {
      problems.push(`the preview drew black (${shot.asShot}), which is what a frame that could not be uploaded looks like`);
    }

    // Exposure up 60, saturation up 50. It has to get brighter, and by more
    // than a rounding difference.
    if (bright(shot.graded) < bright(shot.asShot) + 15) {
      problems.push(`a grade of exposure 60 barely moved the picture: ${shot.asShot} became ${shot.graded}`);
    }

    // The VHS look darkens: scanlines multiply the luma down and the vignette
    // takes the corners.
    if (bright(shot.vhs) >= bright(shot.asShot)) {
      problems.push(`the VHS look did nothing visible: ${shot.asShot} became ${shot.vhs}`);
    }

    if (!shot.flat) problems.push('a valid cube was refused by the parser');
    for (const v of shot.throughLut) {
      // Eight bits per channel through a linear sampler, so allow a count or
      // two either side of 128 rather than insisting on it exactly.
      if (Math.abs(v - 128) > 2) {
        problems.push(`a LUT mapping everything to mid grey gave ${shot.throughLut}, so the 3D texture path is wrong`);
        break;
      }
    }
    if (shot.refused !== false) {
      problems.push('a cube with fewer entries than it declared was accepted, which draws a wrong picture rather than an error');
    }
  }

  fs.rmSync(dir, { recursive: true, force: true });

  console.log(problems.length
    ? 'PROBLEMS:\n  ' + problems.join('\n  ')
    : 'preview ok: ' + JSON.stringify(shot));
  app.exit(problems.length ? 1 : 0);
});

setTimeout(() => { console.error('timed out'); app.exit(2); }, 60000);
