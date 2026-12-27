'use strict';
process.env.KIT_NO_EXTERNAL = '1';   // never the person's real browser: the kit's guard records every external open instead
const { fitCheck } = require('../scripts/kit/window-test.cjs');   // before main: this is what puts the guard in

/*
 * The window, booted offscreen, checked against what it promised.
 *
 * BRIDGE, below, is
 * the only per-tool part of this file. Everything else is the shared
 * conformance test and stays identical across the family, so a fix found in one
 * tool is a fix in all of them.
 *
 * Boots the real window offscreen and checks it renders.
 *
 *   env -u ELECTRON_RUN_AS_NODE electron test/window.test.cjs [screenshot.png]
 *
 * This layer exists for what nothing else catches, and every check below is
 * here because something got through without it: a policy that blocked its own
 * stylesheet, a preload that died silently because a sandboxed preload cannot
 * require a local file, a footer that quietly lost its credit, a window
 * background that drifted away from --bg and flashed the wrong color. It also
 * exercises the media scheme, because a protocol handler that will stream any
 * absolute path is a file read primitive dressed up as a convenience, and the
 * only proof it is not one is watching it refuse.
 */

const { app, BrowserWindow, session, dialog } = require('electron');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

// On Windows a folder the app still holds cannot be deleted, and a throw in
// Electron's main process there is a dialog waiting for a click, which looks
// like a hang. So clean-up never throws, and anything thrown and not caught
// ends the test at once, saying what.
function tidy(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* left for the system's temp clean-up */ }
}
process.on('unhandledRejection', (err) => { console.error('\n  window test: ' + ((err && err.stack) || err)); app.exit(1); });

// Its own Electron profile for every run, removed on exit: a test that hangs
// cannot leave its language (localStorage) or anything else set for the next
// tool's test, and two runs at once never share a profile.
const profile = fs.mkdtempSync(path.join(os.tmpdir(), path.basename(path.resolve(__dirname, '..')) + '-window-test-'));
app.setPath('userData', profile);
process.on('exit', () => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* left for the system's temp clean-up */ } });

// The real handlers and the real window options, so this checks the window
// main actually builds rather than one written here to make the test pass.
// Set before main is required, so main registers its handlers but leaves the
// window to this test.
process.env.JUST_TEST_NO_WINDOW = '1';
const main = require('../src/main.cjs');
if (!require('electron').shell.openExternal.kitGuard) throw new Error('shell.openExternal is not guarded, so a click in this test could open the real browser (KIT_NO_EXTERNAL and the kit guard in scripts/kit/window-test.cjs)');
const { dress } = require('../src/kit/window.cjs');
main.registerHandlers();

const binaries = require('../src/kit/binaries.cjs');
const ROOT = path.join(__dirname, '..');
const RENDERER = path.join(ROOT, 'src', 'renderer');
// The folder for screenshots, if one is given after this file's name; switches
// such as --no-sandbox may come before it, so its place in argv is not fixed.
const shot = (() => {
  const at = process.argv.findIndex((a) => /(^|[\\/])window\.test\.cjs$/.test(a));
  const next = at >= 0 ? process.argv[at + 1] : undefined;
  return next && !next.startsWith('-') ? next : undefined;
})();
const problems = [];

/* === THE ONE PER-TOOL PART ===============================================
 * Every key the renderer is allowed to expect, and nothing else is promised.
 * The first five are the standard set and are in every tool. Just Color's own
 * are below them, one per channel in src/preload.cjs.
 *
 * This is checked in both directions on purpose. A key here and not on the
 * bridge is a renderer calling something that does not exist. A key on the
 * bridge and not here is surface nobody decided to expose.
 * ====================================================================== */
const BRIDGE = [
  // The window's language (the kit's, kit/lang.cjs): main follows it, a wrong translation opens
  // the tool's own issue page, main reloads the window, and a sibling is opened by id only.
  'language', 'translationMistake', 'openSibling', 'reloadWindow',
  'version', 'videoKinds', 'openSite', 'openLicences', 'revealFile', 'skillText', 'openHowItWorks', 'admitDropped', 'fileUrl',
  'pickVideo', 'pickFolder', 'folderButton', 'gather', 'pickLut', 'listLuts', 'readLut',
  'probe', 'thumbnail', 'chooseOutput', 'grade', 'cancelGrade', 'onProgress',
  // Your turn in a flow (the kit's, kit/turn.cjs): an object of three functions.
  'turn',
];

app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});

/* --- checks that do not need a window ---------------------------------- */

function checkWindowOptions() {
  const opts = main.WINDOW_OPTIONS;
  const web = opts.webPreferences || {};
  // The page background is #12131a, and a window that does not match it
  // flashes the old color on launch and shows it around the content while
  // the window is being resized.
  if (String(opts.backgroundColor).toLowerCase() !== '#12131a') {
    problems.push(`window backgroundColor is ${opts.backgroundColor}, should be #12131a`);
  }
  if (web.contextIsolation !== true) problems.push('contextIsolation must be on');
  if (web.nodeIntegration) problems.push('nodeIntegration must be off');
  // The reason the media scheme exists at all. Turning this off to let a
  // local page read local files is not a shortcut, it is removing the wall.
  if (web.webSecurity === false) problems.push('webSecurity is disabled, which the media scheme exists to avoid');
  if (!web.preload) problems.push('no preload, so the page would have no bridge at all');
}

// The two halves of the same color, in two files, which is exactly how they
// came apart last time. Compared rather than assumed.
function checkBackgroundMatchesPalette() {
  // The palette is the kit's now (kit/kit.css), not a file of the tool's own.
  const file = path.join(RENDERER, 'kit', 'kit.css');
  if (!fs.existsSync(file)) return problems.push('src/renderer/kit/kit.css is missing, so the kit is not there');
  const declared = (/--bg:\s*(#[0-9a-f]{3,8})/i.exec(fs.readFileSync(file, 'utf8')) || [])[1];
  if (!declared) return problems.push('the kit does not declare --bg, so the house palette is not there');
  if (declared.toLowerCase() !== String(main.WINDOW_OPTIONS.backgroundColor).toLowerCase()) {
    problems.push(`--bg is ${declared} but the window opens ${main.WINDOW_OPTIONS.backgroundColor}, `
      + 'so the wrong color is painted before the page renders');
  }
}

function checkPolicy() {
  const file = path.join(RENDERER, 'index.html');
  if (!fs.existsSync(file)) return problems.push('src/renderer/index.html is missing');
  const html = fs.readFileSync(file, 'utf8');

  const meta = /<meta[^>]+http-equiv=["']Content-Security-Policy["'][^>]*>/i.exec(html);
  if (!meta) return problems.push('index.html has no Content-Security-Policy');
  // Matched on the quote it opened with, because a policy is full of the
  // other kind: "default-src 'none'" would otherwise be read as "default-src".
  const policy = (/content=(["'])([\s\S]*?)\1/i.exec(meta[0]) || [])[2] || '';

  if (/script-src[^;]*unsafe-(inline|eval)/i.test(policy)) {
    problems.push('the policy allows inline or eval scripts, which defeats it');
  }
  // No unsafe-inline for styles either. Every visual state has to be a class
  // or a custom property, which is what keeps style attributes out.
  if (/style-src[^;]*unsafe-inline/i.test(policy)) {
    problems.push("the policy allows unsafe-inline styles, so a style attribute would work and the rule would rot");
  }
  // If the page shows local files through the scheme, the policy has to say
  // so or they silently never load.
  const media = /media-src([^;]*)/i.exec(policy) || /default-src([^;]*)/i.exec(policy);
  if (!media || !media[1].includes(`${main.MEDIA_SCHEME}:`)) {
    problems.push(`the policy does not allow ${main.MEDIA_SCHEME}:, so local files will not play. `
      + `Add "media-src 'self' ${main.MEDIA_SCHEME}:;" to the meta in index.html`);
  }

  if (!fs.existsSync(path.join(RENDERER, 'licenses.html'))) {
    problems.push('licenses.html is missing, so the licences window would open on nothing');
  }
}

/* --- the media scheme --------------------------------------------------- */

async function checkMediaScheme() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'window-test-'));
  const picked = path.join(dir, 'picked.mp4');
  fs.writeFileSync(picked, Buffer.from('0123456789'));
  const stranger = path.join(dir, 'not-picked.mp4');
  fs.writeFileSync(stranger, Buffer.from('secret'));

  try {
    // Only what was chosen is servable, and this is the one place that grants
    // it. Nothing else in the app may add to that set.
    main.allowMedia([picked]);

    const served = await session.defaultSession.fetch(main.mediaUrl(picked));
    if (served.status !== 200) problems.push(`a picked file was not served, got ${served.status}`);
    else if ((await served.text()) !== '0123456789') problems.push('the picked file came back wrong');

    const ranged = await session.defaultSession.fetch(main.mediaUrl(picked), {
      headers: { Range: 'bytes=2-5' },
    });
    if (ranged.status !== 206) problems.push(`byte ranges are not answered, got ${ranged.status}, so scrubbing would crawl`);
    else if ((await ranged.text()) !== '2345') problems.push('a byte range came back with the wrong bytes');

    // The refusals matter more than the successes. A path that was never
    // chosen, a file outside the working directory entirely, and the same
    // forbidden file reached through a traversal that normalises back to it.
    const forbidden = [
      stranger,
      '/etc/hosts',
      path.join(dir, '..', path.basename(dir), 'not-picked.mp4'),
    ];
    for (const file of forbidden) {
      const refused = await session.defaultSession.fetch(main.mediaUrl(file));
      if (refused.status !== 403 && refused.status !== 404) {
        problems.push(`the media scheme served ${file} with ${refused.status}, which makes it a file read primitive`);
      }
    }
  } catch (err) {
    problems.push('media scheme: ' + err.message);
  } finally {
    tidy(dir);
  }
}

/* --- your turn in a flow (CONTRACT.md section 13) ------------------------ */

/*
 * The belt opens the window with --belt-turn <handoff.json>. Drives the real
 * window the way a flow does: a handoff that is not understood leaves the
 * start screen alone; a good one loads the files as if dropped and shows the
 * bar; Grade it saves into the flow's folder with no Save window and nothing
 * beside the originals; Done writes the done file with the outputs; Skip
 * writes skipped. The bar is held to the window at its smallest size.
 */
async function checkYourTurn(win, makeClip) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'justcolor-turn-')));
  const js = (code) => win.webContents.executeJavaScript(code);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (code, ms = 8000) => { for (let n = 0; n < ms / 100; n++) { if (await js(code)) return true; await wait(100); } return false; };
  const realSave = dialog.showSaveDialog;
  let asked = 0;
  dialog.showSaveDialog = async () => { asked++; return { canceled: true }; };
  const belt = main.turn();
  const run = path.join(root, 'run');
  const inDir = path.join(root, 'in');
  const clipA = path.join(inDir, 'a.mp4');
  const clipB = path.join(inDir, 'b.mp4');
  const handoff = (n, files, extra = {}) => {
    const work = path.join(run, `turn-${n}`);
    fs.mkdirSync(work, { recursive: true });
    const h = { schema: 'ponderdev.turn/1', flow: 'Promo short', step: n, of: 5, tool: 'justcolor', files, address: null, args: [],
      workDir: work, done: path.join(run, `turn-${n}.done.json`), rest: [{ tool: 'justsound', mode: 'turn' }, { tool: 'justcaption', mode: 'turn' }], ...extra };
    const file = path.join(run, `turn-${n}.json`);
    fs.writeFileSync(file, JSON.stringify(h));
    return { h, file };
  };
  const bar = () => js(`(() => { const b = document.querySelector('.k-turn'); if (!b || b.hidden) return null;
    return { where: b.querySelector('.k-turn-where').textContent, next: b.querySelector('.k-turn-next').textContent,
      done: b.querySelector('.k-turn-done').disabled, skip: b.querySelector('.k-turn-skip').disabled, actions: !b.querySelector('.k-turn-actions').hidden,
      high: Math.round(b.getBoundingClientRect().height) }; })()`);
  try {
    fs.mkdirSync(inDir, { recursive: true });
    makeClip(clipA); makeClip(clipB);
    const open = async () => { await win.loadFile(path.join(RENDERER, 'index.html')); await wait(800); };

    // 1. A handoff that is not understood: the app starts as it always did.
    const bad = handoff(1, [clipA], { schema: 'ponderdev.turn/9' });
    if (belt.take(['app', '--belt-turn', bad.file])) problems.push('turn: a handoff with another schema was taken');
    if (belt.take(['app', '--belt-turn', path.join(run, 'nothing.json')])) problems.push('turn: a handoff that is not there was taken');
    if (belt.take(['app', '--belt-turn'])) problems.push('turn: a flag with no file was taken');
    await open();
    if (await bar()) problems.push('turn: a handoff that was not understood still showed the bar');
    if (!(await js(`!document.getElementById('start').hidden && document.getElementById('editor').hidden`))) problems.push('turn: a handoff that was not understood did not leave the start screen');
    if (belt.outputFor('x.mp4')) problems.push('turn: a handoff that was not understood still offered a folder');

    // 2. A good one with two videos: loaded as if dropped, the bar says where this is.
    const one = handoff(2, [clipA, clipB]);
    if (!belt.take(['app', '--belt-turn', one.file])) problems.push('turn: a good handoff was refused');
    await open();
    if (!(await until(`document.getElementById('video-count').textContent === '1 of 2' && / by /.test(document.getElementById('video-facts').textContent)`))) problems.push('turn: the handed files did not load: ' + await js(`document.getElementById('video-count').textContent`));
    let b = await bar();
    if (!b || b.where !== 'Step 2 of 5 in Promo short' || b.next !== 'Next: Just Sound, then 1 more step') problems.push('turn: the bar says ' + JSON.stringify(b));
    if (b && (!b.done || !b.actions)) problems.push('turn: Done was awake before there was a result: ' + JSON.stringify(b));
    if (b && b.high > 40) problems.push('turn: the bar is ' + b.high + ' pixels tall, it should be one slim strip');
    if ((await js(`document.getElementById('start').hidden`)) !== true) problems.push('turn: the start screen was not skipped');
    // Grade it goes to the flow's folder with no Save window, both videos.
    await js(`document.getElementById('go').click()`);
    if (!(await until(`document.getElementById('run').dataset.state === 'done'`, 40000))) problems.push('turn: the grade did not finish: ' + await js(`document.getElementById('run').textContent`));
    if (asked) problems.push('turn: Grade it asked where to save, in a flow it should use the flow\'s folder');
    const made = fs.readdirSync(one.h.workDir).sort();
    if (made.length !== 2 || !made.every((f) => /\.mp4$/.test(f))) problems.push('turn: the flow\'s folder holds ' + JSON.stringify(made));
    if (fs.readdirSync(inDir).sort().join() !== 'a.mp4,b.mp4') problems.push('turn: something was written beside the originals: ' + fs.readdirSync(inDir).join());
    b = await bar();
    if (!b || b.done) problems.push('turn: Done did not wake up after the grade: ' + JSON.stringify(b));
    if (fs.existsSync(one.h.done)) problems.push('turn: the done file was written before Done was pressed');
    await js(`document.querySelector('.k-turn-done').click()`);
    if (!(await until(`/carries on/.test(document.querySelector('.k-turn-next').textContent)`))) problems.push('turn: the bar did not say the flow carries on');
    if (!fs.existsSync(one.h.done)) problems.push('turn: Done wrote no done file');
    else {
      const o = JSON.parse(fs.readFileSync(one.h.done, 'utf8'));
      if (o.schema !== 'ponderdev.turn-done/1' || o.status !== 'done' || o.outputs.length !== 2 || o.outputs.slice().sort().join() !== made.map((f) => path.join(one.h.workDir, f)).join()) problems.push('turn: the done file says ' + JSON.stringify(o));
    }
    if (fs.readdirSync(run).some((f) => f.endsWith('.tmp'))) problems.push('turn: a .tmp file was left by the done file');
    if (belt.active) problems.push('turn: the turn is still open after Done');

    // 3. One video, graded under its own name: the Save step is given the flow's folder.
    const solo = handoff(3, [clipA]);
    if (!belt.take(['app', '--belt-turn', solo.file])) problems.push('turn: the third handoff was refused');
    await open();
    if (!(await until(`/ by /.test(document.getElementById('video-facts').textContent)`))) problems.push('turn: the single video did not load');
    // the bar costs the window nothing, at both sizes and at the smallest (one video, as the studio is fitted)
    const O = main.WINDOW_OPTIONS;
    for (const p of await fitCheck(win, [[O.width, O.height], [O.width, O.minHeight], [O.minWidth, O.minHeight]])) problems.push(`fit in a flow: ${p}`);
    {
      const least = win.getMinimumSize();
      win.setMinimumSize(320, 320);
      try { problems.push(...(await fitCheck(win, [[least[0], least[1]]])).filter((p) => /flow bar/.test(p)).map((p) => `fit in a flow (smallest): ${p}`)); } finally { win.setMinimumSize(...least); }
      win.setContentSize(O.width, O.height);
      await wait(300);
    }
    await js(`document.getElementById('go').click()`);
    if (!(await until(`document.getElementById('run').dataset.state === 'done'`, 40000))) problems.push('turn: the single grade did not finish');
    if (asked) problems.push('turn: a single grade asked where to save');
    const madeSolo = fs.readdirSync(solo.h.workDir);
    if (madeSolo.length !== 1) problems.push('turn: the flow\'s folder holds ' + JSON.stringify(madeSolo));
    if (fs.readdirSync(inDir).sort().join() !== 'a.mp4,b.mp4') problems.push('turn: a single grade wrote beside the original');

    // 4. Skip: no result, nothing carried, and a handoff takes the window over.
    const two = handoff(4, [clipA]);
    if (!belt.take(['app', '--belt-turn', two.file])) problems.push('turn: the fourth handoff was refused');
    await open();
    b = await bar();
    if (!b || b.where !== 'Step 4 of 5 in Promo short') problems.push('turn: the next bar says ' + JSON.stringify(b));
    await js(`document.querySelector('.k-turn-skip').click()`);
    if (!(await until(`/carries on/.test(document.querySelector('.k-turn-next').textContent)`))) problems.push('turn: Skip did not say the flow carries on');
    const sk = fs.existsSync(two.h.done) ? JSON.parse(fs.readFileSync(two.h.done, 'utf8')) : null;
    if (!sk || sk.status !== 'skipped' || sk.outputs.length) problems.push('turn: Skip wrote ' + JSON.stringify(sk));
    if (fs.readdirSync(two.h.workDir).length) problems.push('turn: a skipped step left files in the flow\'s folder');
  } catch (err) {
    problems.push('turn: ' + err.message);
  } finally {
    dialog.showSaveDialog = realSave;
    if (!win.isDestroyed()) { await win.loadFile(path.join(RENDERER, 'index.html')); await wait(500); }
    tidy(root);
  }
}

/* --- closing while a video is being measured ---------------------------- */

// A second app, since this one has to quit: the real window asks for a
// measurement and is closed while a stand-in ffmpeg that never finishes reads.
// The stand-in writes down its process id, and has to be gone with the app.
function checkQuitWhileMeasuring() {
  if (process.platform === 'win32') return;
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'justcolor-quit-')));
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  let pid = 0;
  try {
    const pidFile = path.join(dir, 'pid');
    const clip = path.join(dir, 'clip.mp4');
    execFileSync(binaries.binary('ffmpeg', { root: ROOT, allowPath: true }), ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=10', '-t', '1', clip]);
    fs.symlinkSync(binaries.binary('ffprobe', { root: ROOT, allowPath: true }), path.join(dir, 'ffprobe'));
    fs.writeFileSync(path.join(dir, 'ffmpeg'), `#!/bin/sh\necho $$ > '${pidFile}'\nexec sleep 30\n`, { mode: 0o755 });
    const script = path.join(dir, 'app.cjs');
    fs.writeFileSync(script, `
      const { app, BrowserWindow } = require('electron');
      const fs = require('node:fs');
      app.setPath('userData', ${JSON.stringify(path.join(dir, 'profile'))});
      process.env.JUST_TEST_NO_WINDOW = '1';
      const main = require(${JSON.stringify(path.join(ROOT, 'src', 'main.cjs'))});
      main.registerHandlers();
      app.on('window-all-closed', () => app.quit());
      app.whenReady().then(async () => {
        main.serveMedia();
        const win = new BrowserWindow({ ...main.WINDOW_OPTIONS, show: false, webPreferences: { ...main.WINDOW_OPTIONS.webPreferences, offscreen: true } });
        main.guardClose(win);
        await win.loadFile(${JSON.stringify(path.join(RENDERER, 'index.html'))});
        main.allowMedia([${JSON.stringify(clip)}]);
        await win.webContents.executeJavaScript(${JSON.stringify(`void window.justcolor.probe(${JSON.stringify(clip)}, null)`)});
        while (!fs.existsSync(${JSON.stringify(pidFile)}) || !fs.statSync(${JSON.stringify(pidFile)}).size) await new Promise((r) => setTimeout(r, 20));
        win.close();
      });
      setTimeout(() => app.exit(2), 20000);
    `);
    execFileSync(process.execPath, [script, ...(process.argv.includes('--no-sandbox') ? ['--no-sandbox'] : [])], { env: { ...process.env, JUST_SHARED_FFMPEG: dir }, stdio: 'ignore', timeout: 40000 });
    pid = Number(fs.readFileSync(pidFile, 'utf8'));
    for (let i = 0; i < 50 && alive(pid); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    if (alive(pid)) problems.push('closing the window while a video is being measured left ffmpeg running');
  } catch (err) {
    problems.push('closing while measuring: ' + err.message);
  } finally {
    if (pid && alive(pid)) process.kill(pid, 'SIGKILL');
    tidy(dir);
  }
}

/* --- the window --------------------------------------------------------- */

app.whenReady().then(async () => {
  main.serveMedia();

  checkWindowOptions();
  checkBackgroundMatchesPalette();
  checkPolicy();
  await checkMediaScheme();
  checkQuitWhileMeasuring();

  const win = new BrowserWindow({
    ...main.WINDOW_OPTIONS,
    show: false,
    webPreferences: { ...main.WINDOW_OPTIONS.webPreferences, offscreen: true },
  });
  // The kit's frame, as main gives every window (the kit check makes sure it does).
  dress(win);
  // The close guard main puts on its own window.
  main.guardClose(win);

  if (win.getBackgroundColor().toLowerCase() !== '#12131a') {
    problems.push(`the window came up ${win.getBackgroundColor()}, not #12131a`);
  }

  // Electron 35 moved the details onto the event. Read either shape, so this
  // keeps working across an upgrade rather than silently catching nothing.
  win.webContents.on('console-message', (...received) => {
    const first = received[0];
    const detail = first && typeof first === 'object' && 'level' in first
      ? first
      : { level: received[1], message: received[2] };
    const level = String(detail.level);
    // A blocked resource is reported here and nowhere else, so a policy that
    // refuses its own stylesheet looks like a page that simply came up wrong.
    if (/Content Security Policy/i.test(String(detail.message))) {
      problems.push('the policy blocked something the page needs: ' + detail.message);
    } else if (level === 'error' || level === 'warning' || Number(level) >= 2) {
      problems.push('console: ' + detail.message);
    }
  });
  win.webContents.on('preload-error', (_e, file, err) => {
    problems.push(`preload ${file}: ${err.message}`);
  });
  win.webContents.on('did-fail-load', (_e, code, why) => {
    problems.push(`the page did not load: ${why} (${code})`);
  });

  await win.loadFile(path.join(RENDERER, 'index.html'));
  await new Promise((r) => setTimeout(r, 1200));

  const checks = await win.webContents.executeJavaScript(`(() => {
    const bridge = window[${JSON.stringify('justcolor')}] || {};
    const site = document.getElementById('site');
    const licences = document.getElementById('licences');
    return {
      bridgeIsThere: typeof window[${JSON.stringify('justcolor')}] === 'object' && window[${JSON.stringify('justcolor')}] !== null,
      missing: ${JSON.stringify(BRIDGE)}.filter((k) => k !== 'turn' && typeof bridge[k] !== (k === 'version' ? 'string' : k === 'videoKinds' ? 'object' : k === 'folderButton' ? 'boolean' : 'function')),
      turnBridge: bridge.turn && Object.keys(bridge.turn).sort().join(',') + ':' + Object.values(bridge.turn).every((f) => typeof f === 'function'),
      extra: Object.keys(bridge).filter((k) => !${JSON.stringify(BRIDGE)}.includes(k)),
      mediaUrl: typeof bridge.fileUrl === 'function' ? bridge.fileUrl('/tmp/a b.mp4') : null,
      node: typeof window.require + '/' + typeof window.process,
      bodyBackground: getComputedStyle(document.body).backgroundColor,
      accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
      radius: getComputedStyle(document.documentElement).getPropertyValue('--radius').trim(),
      titlebar: (() => {
        const t = document.querySelector('.titlebar');
        const n = t && t.querySelector('.k-titlebar-name');
        return t ? { h: t.offsetHeight, name: n ? n.textContent : null, title: document.title } : { h: null, name: null, title: document.title };
      })(),
      inlineStyles: document.querySelectorAll('[style]').length,
      hasFooter: !!document.querySelector('footer'),
      siteText: site ? site.innerText.replace(/\\s+/g, ' ').trim() : null,
      licencesText: licences ? licences.innerText.replace(/\\s+/g, ' ').trim() : null,
      // Licences on the left, the credit on the right (the family footer).
      licencesFirst: site && licences
        ? !!(licences.compareDocumentPosition(site) & Node.DOCUMENT_POSITION_FOLLOWING)
        : false,
      promise: (document.querySelector('.k-footer-promise') || {}).textContent,
      inFooter: !!(site && site.closest('footer')) && !!(licences && licences.closest('footer')),
      title: document.title,
      name: (document.querySelector('#start h1') || {}).childNodes ? document.querySelector('#start h1').childNodes[0].textContent : null,
      version: (document.querySelector('#start .k-version') || {}).textContent,
      line: (document.querySelector('#start .sub') || {}).textContent,
      say: (document.querySelector('#start .k-zone-say') || {}).textContent,
      choose: (document.getElementById('browse') || {}).textContent,
      folderButton: !!document.getElementById('browse-folder'),
      bridgeFolderButton: bridge.folderButton,
      skillLine: !!document.querySelector('#start .k-skill'),
      editorHidden: document.getElementById('editor').hidden,
    };
  })()`);

  if (!checks.bridgeIsThere) problems.push('the preload did not expose window.justcolor at all');
  if (checks.missing.length) problems.push('the bridge is missing: ' + checks.missing.join(', '));
  if (checks.turnBridge !== 'answer,current,onTurn:true') problems.push('the bridge\'s turn is not answer, current and onTurn: ' + checks.turnBridge);
  if (checks.extra.length) problems.push('the bridge exposes more than it promised: ' + checks.extra.join(', '));
  if (checks.node !== 'undefined/undefined') problems.push('node leaked into the page: ' + checks.node);
  if (!/^justcolor-media:\/\//.test(String(checks.mediaUrl))) {
    problems.push('fileUrl does not return a media scheme URL: ' + checks.mediaUrl);
  }
  if (String(checks.mediaUrl).includes(' ')) problems.push('fileUrl left a space unencoded, so paths with spaces will not open');

  // A stylesheet that did not apply is the usual sign of a policy blocking
  // its own assets, so this reads a computed value rather than looking for
  // the tag, which would be there either way.
  if (checks.bodyBackground === 'rgba(0, 0, 0, 0)') {
    problems.push('the stylesheet did not apply, check the Content Security Policy');
  }
  if (!checks.accent) problems.push('--accent is not set, so the house palette is not loaded');
  if (!checks.radius) problems.push('--radius is not set, so the house palette is not loaded');
  // The title strip: under the traffic lights on a Mac; on Windows and Linux
  // the app's own dark title bar, the system buttons' height, with the
  // window's name in it (the kit's frame, decided 2026-11-20).
  if (checks.titlebar.h !== (process.platform === 'darwin' ? 28 : 32)) {
    problems.push(`the title strip on ${process.platform} is ${checks.titlebar.h}px high`);
  }
  if (process.platform === 'darwin' ? checks.titlebar.name !== null : (!checks.titlebar.title || checks.titlebar.name !== checks.titlebar.title)) {
    problems.push(`the title bar's name on ${process.platform}: ${JSON.stringify(checks.titlebar)}`);
  }
  if (checks.inlineStyles) {
    problems.push(`${checks.inlineStyles} style attributes in the page, which the policy blocks. Put them in the stylesheet`);
  }

  // The start screen, option A: the name with its version, one line, the drop
  // zone saying a folder can be dropped, the skill line, nothing else yet.
  if (checks.name !== 'Just Color' || checks.version !== require('../package.json').version) problems.push(`start screen name or version is wrong: ${checks.name} / ${checks.version}`);
  if (checks.line !== 'Make a video look right. Convert it, grade it, give it a look.') problems.push('start screen line is wrong: ' + checks.line);
  const kinds = await win.webContents.executeJavaScript(`document.querySelector('#start .k-zone-takes').textContent`);
  const unnamed = require('../src/kit/scan.cjs').VIDEO.filter((e) => !new RegExp(`(^|[ ,])${e.slice(1)}($|[ ,:])`, 'i').test(kinds));
  if (unnamed.length) problems.push(`the start screen does not name ${unnamed}: ${kinds}`);
  if (checks.say !== 'Drop videos or a folder here') problems.push('drop zone sentence is wrong: ' + checks.say);
  if (checks.choose !== 'Choose videos') problems.push('the choose button is wrong: ' + checks.choose);
  // A Mac's picker takes files and folders at once; Windows and Linux have a
  // second button for folders (decided 2026-11-20).
  if (checks.bridgeFolderButton !== (process.platform !== 'darwin') || checks.folderButton !== checks.bridgeFolderButton) problems.push(`Choose a folder should show on Windows and Linux only: ${process.platform} / ${checks.bridgeFolderButton} / ${checks.folderButton}`);
  if (!checks.skillLine) problems.push('the start screen has no skill line');
  if (!checks.editorHidden) problems.push('before a video, only the start screen should show');

  if (!checks.hasFooter) problems.push('there is no footer, and the footer is not optional');
  if (!checks.inFooter) problems.push('the two footer controls are not in the footer');
  if (!/^Powered by PonderDev$/.test(String(checks.siteText))) {
    problems.push('the PonderDev credit is wrong or missing: ' + checks.siteText);
  }
  if (!/^Licences and credits$/.test(String(checks.licencesText))) {
    problems.push('the licences control is wrong or missing: ' + checks.licencesText);
  }
  if (!checks.licencesFirst) problems.push('the footer controls are the wrong way round, the licences come first');
  if (checks.promise !== 'Nothing is uploaded, and your originals are never touched.') problems.push('the footer promise is not the family\'s: ' + checks.promise);

  /* --- a real video dropped on the window ------------------------------- */

  // Through Chromium's own drop path (the same one a drag from Finder, Explorer
  // or a Linux file manager takes), so the path comes from the bridge as it
  // would for a person. Needs ffmpeg to make a clip; without one this part is
  // skipped, as the command line tests are.
  let ffmpeg = null;
  try { ffmpeg = binaries.binary('ffmpeg', { root: path.join(__dirname, '..'), allowPath: true }); } catch (err) { ffmpeg = null; }
  if (ffmpeg) {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'justcolor-window-'));
    const makeClip = (file, size = '320x240') => execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=25`, '-t', '1', '-c:v', 'libx264', '-preset', 'ultrafast',
      '-pix_fmt', 'yuv420p', file]);
    const drop = async (target) => {
      const cdp = win.webContents.debugger;
      cdp.attach('1.3');
      for (const type of ['dragEnter', 'dragOver', 'drop']) {
        await cdp.sendCommand('Input.dispatchDragEvent', { type, x: 360, y: 300, data: { items: [], files: [].concat(target), dragOperationsMask: 1 } });
      }
      cdp.detach();
    };
    const clip = path.join(work, 'beach.mp4');
    makeClip(clip);
    await drop(clip);
    const editor = await win.webContents.executeJavaScript(`(async () => {
      const $ = (id) => document.getElementById(id);
      for (let i = 0; i < 80 && !/ by /.test($('video-facts').textContent); i++) await new Promise((r) => setTimeout(r, 100));
      const box = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width), height: Math.round(r.height) }; };
      const app = $('app');
      return {
        startHidden: $('start').hidden,
        editorShown: !$('editor').hidden,
        studio: $('editor').classList.contains('k-studio'),
        name: $('video-name').textContent,
        facts: $('video-facts').textContent,
        ar: $('editor').style.getPropertyValue('--frame-ar'),
        sliders: document.querySelectorAll('#sliders .bipolar input[type=range]').length,
        pills: document.querySelectorAll('#sliders .bipolar .pill').length,
        frame: box('.k-preview'),
        track: box('.k-track'),
        export: box('.k-export'),
        side: box('.k-side'),
        main: box('.k-studio-main'),
        scrolls: app.scrollHeight > app.clientHeight + 1,
        win: { w: innerWidth, h: innerHeight },
        go: $('go').textContent,
        play: $('play').textContent.trim(),
        // A custom property set through the style object (the frame's shape) is
        // how the kit's pages say a dynamic value (the progress bar's own fill is set the same way, from script); a style attribute written in
        // the markup would carry real properties.
        inlineStyles: [...document.querySelectorAll('[style]')].filter((n) => !n.classList.contains('k-run-fill') && [...n.style].some((k) => !k.startsWith('--'))).map((n) => n.tagName + '.' + n.className + ' ' + n.getAttribute('style')),
      };
    })()`);
    if (!editor.startHidden || !editor.editorShown || !editor.studio) problems.push('a dropped video should replace the start screen with the studio: ' + JSON.stringify(editor));
    if (editor.name !== 'beach.mp4' || !/^320 by 240, 0:01, 25\.00 fps, no sound$/.test(editor.facts)) problems.push('the video name or facts are wrong: ' + editor.name + ' / ' + editor.facts);
    if (Math.abs(Number(editor.ar) - 320 / 240) > 0.001) problems.push('the frame should take the picture\'s shape: ' + editor.ar);
    if (editor.sliders !== 7 || editor.pills !== 7) problems.push(`there should be seven sliders with a pill each: ${editor.sliders} / ${editor.pills}`);
    // The studio is exactly the window: nothing scrolls, and the export spot
    // ends where the side and the main column end.
    if (editor.scrolls) problems.push('the studio is taller than the window: ' + JSON.stringify(editor.win));
    if (editor.export.bottom !== editor.side.bottom || editor.side.bottom !== editor.main.bottom) problems.push('the export spot, side and main column should end together: ' + JSON.stringify({ export: editor.export.bottom, side: editor.side.bottom, main: editor.main.bottom }));
    if (editor.go !== 'Grade it' || editor.play !== 'Play') problems.push('the main button or Play is wrong: ' + editor.go + ' / ' + editor.play);
    if (editor.inlineStyles.length) problems.push('style attributes in the studio: ' + editor.inlineStyles.join('; '));

    // Short windows: the export button stays in view, in the two-column studio
    // (at the least width) and in one column (800 wide), at the height an
    // 800x600 screen leaves (decided 2026-11-20).
    for (const width of [main.WINDOW_OPTIONS.minWidth, 800]) {
      const was = win.getContentSize();
      const least = win.getMinimumSize();
      win.setMinimumSize(320, 320);
      win.setContentSize(width, 520);
      await new Promise((r) => setTimeout(r, 300));
      const small = await win.webContents.executeJavaScript(`(() => {
        const b = document.getElementById('go').getBoundingClientRect();
        return { top: Math.round(b.top), bottom: Math.round(b.bottom), view: innerHeight };
      })()`);
      win.setMinimumSize(...least);
      win.setContentSize(...was);
      await new Promise((r) => setTimeout(r, 300));
      if (small.bottom > small.view || small.top < 0) problems.push(`in a ${width}x520 window Grade it is out of view: ` + JSON.stringify(small));
    }

    /* --- hand-set values, keyboard, errors, double press ------------------- */

    const evalIn = (code) => win.webContents.executeJavaScript(code);
    const settle = (expr, tries = 150) => evalIn(`(async () => { for (let i = 0; i < ${tries} && !(${expr}); i++) await new Promise((r) => setTimeout(r, 100)); return !!(${expr}); })()`);

    // A conversion LUT changed after the sliders were moved by hand keeps them,
    // says so, and the "fitted" note stops claiming what is no longer true.
    const byHand = await evalIn(`(() => {
      const s = document.getElementById('s-exposure');
      s.value = '25'; s.dispatchEvent(new Event('input', { bubbles: true }));
      return document.getElementById('auto-note').textContent;
    })()`);
    if (/^Fitted/.test(byHand)) problems.push('the note still says Fitted after a slider was moved by hand: ' + byHand);
    await evalIn(`(() => {
      const lut = document.getElementById('lut');
      lut.value = [...lut.options].find((o) => o.value).value;
      lut.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await settle(`/kept/.test(document.getElementById('auto-note').textContent) || /^Fitted/.test(document.getElementById('auto-note').textContent)`);
    const afterLut = await evalIn(`({ exposure: document.getElementById('s-exposure').value, note: document.getElementById('auto-note').textContent, title: document.getElementById('lut').title })`);
    if (afterLut.exposure !== '25') problems.push('changing the LUT re-fitted a slider the person had set (Exposure 25 became ' + afterLut.exposure + ')');
    if (!/kept/.test(afterLut.note)) problems.push('changing the LUT should say the settings were kept: ' + afterLut.note);
    if (!afterLut.title) problems.push('the LUT select should carry its whole name as a tooltip');

    // Hold to compare and a slider back to 0, from the keyboard alone.
    const keys = await evalIn(`(() => {
      const c = document.getElementById('compare');
      const key = (el, type, k) => el.dispatchEvent(new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true }));
      key(c, 'keydown', ' ');
      const heldSpace = state.comparing;
      key(c, 'keyup', ' ');
      const freed = !state.comparing;
      key(c, 'keydown', 'Enter');
      const heldEnter = state.comparing;
      key(c, 'keyup', 'Enter');
      const s = document.getElementById('s-exposure');
      key(s, 'keydown', '0');
      return { heldSpace, freed, heldEnter, after: !state.comparing, zero: s.value };
    })()`);
    if (!keys.heldSpace || !keys.freed || !keys.heldEnter || !keys.after) problems.push('Hold to compare does not work from the keyboard: ' + JSON.stringify(keys));
    if (keys.zero !== '0') problems.push('a slider cannot be put back to 0 from the keyboard: ' + keys.zero);

    // A drop while a video is open is ignored on purpose, and says why.
    const dropped = await evalIn(`(() => {
      document.dispatchEvent(new DragEvent('drop', { dataTransfer: new DataTransfer(), bubbles: true, cancelable: true }));
      const n = document.getElementById('drop-note');
      return { shown: !n.hidden, text: n.textContent };
    })()`);
    if (!dropped.shown || !/already open/.test(dropped.text)) problems.push('a drop on an open video should say why it was left alone: ' + JSON.stringify(dropped));

    // read-lut reads only a LUT that was chosen or shipped.
    const readLut = await evalIn(`(async () => {
      const out = {};
      try { out.refused = String(await window.justcolor.readLut(${JSON.stringify(clip)})); } catch (err) { out.refused = 'refused'; }
      const luts = await window.justcolor.listLuts();
      out.builtIn = typeof (await window.justcolor.readLut(luts[0].path));
      return out;
    })()`);
    if (readLut.refused !== 'refused') problems.push('read-lut read a file that was never chosen as a LUT: ' + readLut.refused.slice(0, 40));
    if (readLut.builtIn !== 'string') problems.push('read-lut should still read the LUT that shipped');

    // A double press on Grade it opens one Save window, and a Windows device
    // name is refused there rather than being graded into.
    const realSave = dialog.showSaveDialog;
    let saves = 0;
    dialog.showSaveDialog = async () => { saves += 1; return { canceled: true }; };
    await evalIn(`(() => { const g = document.getElementById('go'); g.click(); g.click(); })()`);
    await new Promise((r) => setTimeout(r, 600));
    if (saves !== 1) problems.push('a double press on Grade it opened the Save window ' + saves + ' times');
    if (await evalIn(`document.getElementById('go').disabled`)) problems.push('Grade it stayed disabled after the Save window was cancelled');
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: path.join(work, 'CON.mp4') });
    await evalIn(`document.getElementById('go').click()`);
    await settle(`!document.getElementById('error').hidden`, 50);
    const device = await evalIn(`({ text: document.getElementById('error').textContent, focus: document.activeElement && document.activeElement.id })`);
    dialog.showSaveDialog = realSave;
    if (!/Windows keeps that name/.test(device.text) || device.focus !== 'error') problems.push('a device name in the Save window should be refused, with focus on the error: ' + JSON.stringify(device));
    if (fs.existsSync(path.join(work, 'CON.mp4'))) problems.push('a file was written under a Windows device name');

    // The Save window's type follows the chosen Format, so the name it offers and
    // the type it is on agree.
    let offered = null;
    dialog.showSaveDialog = async (_w, options) => { offered = options; return { canceled: true }; };
    await evalIn(`window.justcolor.chooseOutput('beach-graded.mkv', { video: ${JSON.stringify(clip)}, lut: null, grade: null, look: 'none', output: { format: 'mkv' } })`);
    dialog.showSaveDialog = realSave;
    if (!offered || offered.filters[0].extensions[0] !== 'mkv' || !/\.mkv$/.test(offered.defaultPath)) problems.push('the Save window should open on the chosen Format and a name that agrees: ' + JSON.stringify(offered));

    // Fit with nothing to fit to leaves the sliders where the person put them,
    // and says so rather than claiming a fit.
    const refused = await evalIn(`(async () => {
      const was = { m: state.measurements, g: state.grade, t: state.touched };
      const note = () => document.getElementById('auto-note').textContent;
      state.grade = { ...plan.DEFAULT_GRADE, exposure: 25 };
      state.touched = true;
      state.measurements = { ...was.m, stats: { ymin: 16, ylow: 17, yavg: 18, yhigh: 22, ymax: 30, uavg: 128, vavg: 128, satavg: 2 } };
      await fit();
      const noisy = { exposure: state.grade.exposure, touched: state.touched, note: note() };
      state.measurements = { ...was.m, stats: null };
      await fit();
      const none = { exposure: state.grade.exposure, note: note() };
      state.measurements = was.m; state.grade = { ...plan.DEFAULT_GRADE }; state.touched = false; syncSliders();
      return { noisy, none };
    })()`);
    if (refused.noisy.exposure !== 25 || !refused.noisy.touched || /^Fitted/.test(refused.noisy.note) || !/left as they were/.test(refused.noisy.note)) problems.push('Fit on noisy black should leave a hand-set slider and say so: ' + JSON.stringify(refused.noisy));
    if (refused.none.exposure !== 25 || !/Nothing could be measured/.test(refused.none.note)) problems.push('Fit with nothing measured should leave a hand-set slider and say so: ' + JSON.stringify(refused.none));

    // A measurement that is overtaken by a newer one writes nothing, and a LUT
    // that failed is not taken off when another one has been chosen since.
    const raced = await evalIn(`(async () => {
      const real = probeFn;
      const fake = (lut) => ({ width: 320, height: 240, duration: 1, fps: 25, hasAudio: false, stats: null, tag: lut });
      const was = { lut: state.lut, luts: state.luts, m: state.measurements };
      probeFn = (f, lut) => new Promise((res) => setTimeout(() => res(fake(lut)), lut === 'slow' ? 300 : 10));
      const first = measure('slow');
      const second = measure('quick');
      const answers = [await first, await second];
      const kept = state.measurements.tag;

      state.luts = [{ name: 'bad', path: 'bad', builtIn: false }, { name: 'newer', path: 'newer', builtIn: false }];
      probeFn = (f, lut) => (lut === 'bad'
        ? new Promise((_, rej) => setTimeout(() => rej(new Error('ffmpeg could not read the LUT bad. Check it.')), 200))
        : Promise.resolve(fake(lut)));
      state.lut = 'bad';
      const run = measureOrDropLut(null);
      await new Promise((r) => setTimeout(r, 50));
      state.lut = 'newer';
      const result = await run;
      const out = { answers: answers.map((a) => (a && a.superseded) === true), kept, superseded: result.superseded === true, lut: state.lut, listed: state.luts.map((l) => l.path) };
      probeFn = real; state.lut = was.lut; state.luts = was.luts; state.measurements = was.m;
      return out;
    })()`);
    if (!raced.answers[0] || raced.answers[1] || raced.kept !== 'quick') problems.push('an overtaken measurement wrote over the newer one: ' + JSON.stringify(raced));
    if (!raced.superseded || raced.lut !== 'newer' || raced.listed.join() !== 'bad,newer') problems.push('a superseded LUT run dropped or reset the wrong LUT: ' + JSON.stringify(raced));

    // A LUT ffmpeg cannot use is said beside the LUT control, with focus there,
    // and it comes off.
    fs.writeFileSync(path.join(work, 'look-broken.cube'), 'this is not a cube file\n');
    const realOpen = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path.join(work, 'look-broken.cube')] });
    await evalIn(`state.touched = true; document.getElementById('auto-note').textContent = 'Set by hand.'`);
    await evalIn(`document.getElementById('pick-lut').click()`);
    await settle(`!document.getElementById('lut-error').hidden`, 200);
    dialog.showOpenDialog = realOpen;
    const bad = await evalIn(`({ text: document.getElementById('lut-error').textContent, focus: document.activeElement && document.activeElement.id, lut: document.getElementById('lut').value, under: document.getElementById('error').hidden })`);
    if (!/taken off/.test(bad.text) || bad.focus !== 'lut-error' || /look-broken/.test(bad.lut) || !bad.under) problems.push('a broken LUT should be said beside the control, with focus there, and taken off: ' + JSON.stringify(bad));
    // With sliders touched, a refused LUT is not reported as one the settings were kept for.
    const afterBad = await evalIn(`document.getElementById('auto-note').textContent`);
    if (/kept for the new LUT/.test(afterBad) || !/refused/.test(afterBad)) problems.push('a refused LUT should not be called a new one the settings were kept for: ' + afterBad);
    await evalIn(`state.touched = false`);


    /* --- a folder, end to end ---------------------------------------------- */

    // A folder dropped on the window comes in whole (decided 2026-11-20): its
    // videos, subfolders too, in the order a file browser lists them; hidden
    // files, a Mac's ._ files and Just Color's own earlier results are passed
    // over; a file that only looks like a video stays in and fails with its
    // reason. Graded, they go into a new folder beside it,
    // subfolders mirrored, the folder itself untouched.
    // The setting is kept between runs, so start from the default.
    await win.webContents.executeJavaScript(`localStorage.removeItem('justcolor.settings'); document.getElementById('again').click()`);
    const parent = path.join(work, 'Trips');
    const folder = path.join(parent, 'Beach day');
    fs.mkdirSync(path.join(folder, 'sub'), { recursive: true });
    makeClip(path.join(folder, 'a.mp4'));
    makeClip(path.join(folder, 'sub', 'b.mp4'), '160x120');
    makeClip(path.join(folder, 'a-graded.mp4'));          // an earlier result
    makeClip(path.join(folder, '.hidden.mp4'));
    fs.writeFileSync(path.join(folder, '._a.mp4'), 'not a video');
    fs.writeFileSync(path.join(folder, 'bad.mp4'), 'not a video either');
    fs.writeFileSync(path.join(folder, 'notes.txt'), 'words');
    const list = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map((f) => f.split(path.sep).join('/')).sort() : []);
    const before = list(folder);
    const waitFor = (expr) => win.webContents.executeJavaScript(`(async () => { for (let i = 0; i < 100 && !(${expr}); i++) await new Promise((r) => setTimeout(r, 100)); return !!(${expr}); })()`);
    const waitDone = () => waitFor(`document.getElementById('run').dataset.state === 'done' || document.getElementById('run').dataset.state === 'failed'`);

    await drop(folder);
    await waitFor(`/ by /.test(document.getElementById('video-facts').textContent)`);
    const many = await win.webContents.executeJavaScript(`(() => {
      const $ = (id) => document.getElementById(id);
      return {
        editor: !$('editor').hidden,
        name: $('video-name').textContent,
        nav: !$('video-nav').hidden,
        count: $('video-count').textContent,
        note: $('batch-note').textContent,
        go: $('go').textContent,
        field: !$('where-field').hidden,
        hint: $('where-hint').textContent,
        ticked: $('beside').checked,
        prev: $('prev').disabled,
        next: $('next').disabled,
      };
    })()`);
    if (!many.editor || many.name !== 'a.mp4' || !many.nav || many.count !== '1 of 3') problems.push('a folder should bring in 3 videos, starting at a.mp4: ' + JSON.stringify(many));
    if (many.go !== 'Grade 3 videos') problems.push('the main button should count the videos: ' + many.go);
    if (!many.prev || many.next) problems.push('Previous should be off on the first video and Next on: ' + JSON.stringify(many));
    if (many.note !== 'The sliders, the LUT, the look and the format go on all 3 videos. Fit to this footage measures the one you are looking at.') problems.push('the all-videos note is wrong: ' + many.note);
    if (!many.field || many.ticked || many.hint !== 'Otherwise they go in a new folder beside it, Beach day (graded), and the folder itself is left as it is.') problems.push('the Save next to the originals setting is wrong with a folder in: ' + JSON.stringify(many));

    // The videos are picture tiles, the current one selected; a tile gets its frame and length.
    const tiles = await win.webContents.executeJavaScript(`(async () => {
      const $ = (id) => document.getElementById(id);
      for (let i = 0; i < 80 && document.querySelectorAll('#video-tiles .k-tile-pic img').length < 2; i++) await new Promise((r) => setTimeout(r, 100));
      const lis = [...document.querySelectorAll('#video-tiles .k-tile')];
      return { n: lis.length, sel: lis.map((l) => l.getAttribute('aria-selected')), imgs: document.querySelectorAll('#video-tiles .k-tile-pic img').length, badge: !!document.querySelector('#video-tiles .k-tile-badge') && document.querySelector('#video-tiles .k-tile-badge').textContent, cap: lis[0] && lis[0].querySelector('.k-tile-caption').textContent };
    })()`);
    if (tiles.n !== 3 || tiles.sel[0] !== 'true' || tiles.sel[1] !== 'false' || tiles.cap !== 'a.mp4') problems.push('a folder of 3 should show 3 tiles with the first selected: ' + JSON.stringify(tiles));
    if (tiles.imgs < 1 || !tiles.badge) problems.push('a video tile should get its frame and its length: ' + JSON.stringify(tiles));

    // Moving on keeps the grade, and an unreadable video says so.
    const moved = await win.webContents.executeJavaScript(`(async () => {
      const $ = (id) => document.getElementById(id);
      $('s-contrast').value = '37';
      $('s-contrast').dispatchEvent(new Event('input', { bubbles: true }));
      $('next').click();
      for (let i = 0; i < 50 && $('video-name').textContent !== 'bad.mp4'; i++) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 600));
      const bad = { name: $('video-name').textContent, count: $('video-count').textContent, error: $('error').textContent };
      $('next').click();
      for (let i = 0; i < 50 && $('video-name').textContent !== 'b.mp4'; i++) await new Promise((r) => setTimeout(r, 100));
      // Measuring takes five samples now, so wait for the answer, not a pause.
      for (let i = 0; i < 80 && !$('editor').style.getPropertyValue('--frame-ar'); i++) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 300));
      const last = { name: $('video-name').textContent, next: $('next').disabled, contrast: $('s-contrast').value, ar: $('editor').style.getPropertyValue('--frame-ar') };
      $('prev').click();
      $('prev').click();
      return { bad, last };
    })()`);
    if (moved.bad.name !== 'bad.mp4' || moved.bad.count !== '2 of 3' || !moved.bad.error) problems.push('a video that cannot be read should say so when it is moved to: ' + JSON.stringify(moved.bad));
    if (moved.last.name !== 'b.mp4' || !moved.last.next || moved.last.contrast !== '37' || Math.abs(Number(moved.last.ar) - 4 / 3) > 0.001) problems.push('moving to the next video should keep the grade: ' + JSON.stringify(moved.last));

    await waitFor(`document.getElementById('video-name').textContent === 'a.mp4'`);
    await win.webContents.executeJavaScript(`document.getElementById('go').click()`);
    await waitDone();
    const done = await win.webContents.executeJavaScript(`(() => {
      const q = (sel) => document.querySelector(sel);
      return {
        state: document.getElementById('run').dataset.state,
        title: q('#run .k-run-done-title').textContent,
        detail: q('#run .k-run-done-detail').textContent,
        where: q('#run .k-run-done-where').textContent,
        revealText: document.getElementById('reveal').textContent,
        revealShown: !document.getElementById('reveal').hidden,
        rows: [...document.querySelectorAll('#run .k-run-queue li')].map((li) => li.dataset.q + ':' + li.querySelector('.k-q-name').textContent + ':' + ((li.querySelector('.k-q-note') || {}).textContent || '')),
      };
    })()`);
    const results = folder + ' (graded)';
    if (done.state !== 'done' || done.title !== 'Done. 2 graded, 1 could not be read or graded.') problems.push('the folder done line is wrong: ' + JSON.stringify(done));
    if (done.where !== 'Saved 2 files in Beach day (graded)' || !done.revealShown || done.revealText !== 'Show me the folder') problems.push('the folder where line or Show me the folder is wrong: ' + JSON.stringify(done));
    if (done.rows.length !== 3 || done.rows[0] !== 'done:a.mp4:' || !/^failed:bad\.mp4:.+/.test(done.rows[1]) || done.rows[2] !== 'done:b.mp4:') problems.push('the queue rows are wrong: ' + JSON.stringify(done.rows));
    if (list(results).join(',') !== 'a-graded.mp4,sub,sub/b-graded.mp4') problems.push('the results folder should hold a-graded.mp4 and sub/b-graded.mp4: ' + list(results).join(', '));
    if (list(folder).join(',') !== before.join(',')) problems.push('the folder itself was changed: ' + list(folder).join(', '));

    // Eight videos at the smallest window: the name keeps a sane width, Previous
    // and Next stay in the card, and the arrow keys walk the tiles one by one.
    {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      const eight = path.join(work, 'Eight clips');
      fs.mkdirSync(eight);
      for (let i = 1; i <= 8; i++) makeClip(path.join(eight, `black-lagoon-sunset-take-${String(i).padStart(2, '0')}.mp4`));
      await win.webContents.executeJavaScript(`document.getElementById('again').click()`);
      await drop(eight);
      await waitFor(`/ by /.test(document.getElementById('video-facts').textContent)`);
      const O8 = main.WINDOW_OPTIONS;
      const was8 = win.getContentSize();
      const least8 = win.getMinimumSize();
      win.setMinimumSize(320, 320);
      win.setContentSize(O8.minWidth, O8.minHeight);
      await wait(400);
      try {
        const lay = await win.webContents.executeJavaScript(`(() => {
          const r = (sel) => document.querySelector(sel).getBoundingClientRect();
          const card = r('.k-detail'), main = r('.k-studio-main'), prev = r('#prev'), next = r('#next'), name = r('#video-name');
          return { tiles: document.querySelectorAll('#video-tiles .k-tile').length, nameWidth: Math.round(name.width), prevBottom: Math.round(prev.bottom), nextBottom: Math.round(next.bottom), cardBottom: Math.round(card.bottom), mainBottom: Math.round(main.bottom), view: innerHeight, cardHeight: Math.round(card.height) };
        })()`);
        if (lay.tiles !== 8) problems.push('eight videos should be eight tiles: ' + JSON.stringify(lay));
        if (lay.nameWidth < 120) problems.push('with eight videos the name column is squeezed: ' + JSON.stringify(lay));
        if (lay.prevBottom > lay.cardBottom || lay.nextBottom > lay.cardBottom || lay.nextBottom > lay.mainBottom || lay.nextBottom > lay.view) problems.push('with eight videos Previous and Next should be inside the card and in view: ' + JSON.stringify(lay));
        // Two ArrowRight presses, from the keyboard, move two videos, with the focus kept on the tiles.
        await win.webContents.executeJavaScript(`document.querySelector('#video-tiles .k-tile[aria-selected="true"]').focus()`);
        const press = async (key) => {
          win.webContents.sendInputEvent({ type: 'keyDown', keyCode: key });
          win.webContents.sendInputEvent({ type: 'keyUp', keyCode: key });
          await wait(300);
        };
        await press('Right');
        await waitFor(`document.getElementById('video-count').textContent === '2 of 8' && /by/.test(document.getElementById('video-facts').textContent)`);
        await press('Right');
        await waitFor(`document.getElementById('video-count').textContent === '3 of 8' && /by/.test(document.getElementById('video-facts').textContent)`);
        const keys = await win.webContents.executeJavaScript(`(() => {
          const li = document.activeElement;
          const sel = document.querySelector('#video-tiles .k-tile[aria-selected="true"]');
          const l = document.getElementById('video-tiles').getBoundingClientRect(), t = sel.getBoundingClientRect();
          return { count: document.getElementById('video-count').textContent, name: document.getElementById('video-name').textContent, focusIsTile: !!li.closest && !!li.closest('#video-tiles'), focusId: li.dataset && li.dataset.id, selId: sel.dataset.id, inView: t.left >= l.left - 1 && t.right <= l.right + 1 };
        })()`);
        if (keys.count !== '3 of 8' || keys.name !== 'black-lagoon-sunset-take-03.mp4' || !keys.focusIsTile || keys.focusId !== keys.selId) problems.push('two ArrowRight presses should move two videos and keep the focus on the tile: ' + JSON.stringify(keys));
        // Next walks the row on: the selected tile is scrolled into view.
        await win.webContents.executeJavaScript(`(async () => { for (let i = 0; i < 6; i++) { document.getElementById('next').click(); for (let k = 0; k < 80 && document.getElementById('video-count').textContent !== (4 + i) + ' of 8'; k++) await new Promise((r) => setTimeout(r, 50)); for (let k = 0; k < 80 && !/ by /.test(document.getElementById('video-facts').textContent); k++) await new Promise((r) => setTimeout(r, 50)); } })()`);
        await wait(300);
        const shown = await win.webContents.executeJavaScript(`(() => {
          const sel = document.querySelector('#video-tiles .k-tile[aria-selected="true"]');
          const l = document.getElementById('video-tiles').getBoundingClientRect(), t = sel.getBoundingClientRect();
          return { count: document.getElementById('video-count').textContent, inView: t.left >= l.left - 1 && t.right <= l.right + 1, imgs: document.querySelectorAll('#video-tiles .k-tile-pic img').length };
        })()`);
        if (shown.count !== '8 of 8' || !shown.inView) problems.push('the selected tile should be scrolled into view after Next: ' + JSON.stringify(shown));
      } finally {
        win.setMinimumSize(...least8);
        win.setContentSize(...was8);
        await wait(300);
      }
    }

    // The same folder again goes into a new folder, never into the first, and
    // the parent dropped whole takes Beach day's videos once, not its results.
    await win.webContents.executeJavaScript(`document.getElementById('again').click()`);
    await drop(parent);
    await waitFor(`/ by /.test(document.getElementById('video-facts').textContent)`);
    const parentIn = await win.webContents.executeJavaScript(`({ count: document.getElementById('video-count').textContent, field: !document.getElementById('where-field').hidden, hint: document.getElementById('where-hint').textContent })`);
    if (parentIn.count !== '1 of 3') problems.push('the parent folder should bring in Beach day\'s 3 videos and not its results: ' + JSON.stringify(parentIn));
    if (!/\(graded\)/.test(parentIn.hint) && !/Trips/.test(parentIn.hint)) problems.push('the setting hint should name a results folder: ' + parentIn.hint);
    await win.webContents.executeJavaScript(`document.getElementById('go').click()`);
    await waitDone();
    const second = await win.webContents.executeJavaScript(`document.querySelector('#run .k-run-done-where').textContent`);
    if (second !== 'Saved 2 files in Trips (graded)' || list(parent + ' (graded)').join(',') !== 'Beach day,Beach day/a-graded.mp4,Beach day/sub,Beach day/sub/b-graded.mp4') problems.push('a parent folder\'s results should go in Trips (graded), mirrored: ' + second + ' / ' + list(parent + ' (graded)').join(', '));
    await win.webContents.executeJavaScript(`document.getElementById('again').click()`);
    await drop(folder);
    await waitFor(`/ by /.test(document.getElementById('video-facts').textContent)`);
    await win.webContents.executeJavaScript(`document.getElementById('go').click()`);
    await waitDone();
    const third = await win.webContents.executeJavaScript(`document.querySelector('#run .k-run-done-where').textContent`);
    if (third !== 'Saved 2 files in Beach day (graded) 2' || list(results + ' 2').join(',') !== 'a-graded.mp4,sub,sub/b-graded.mp4') problems.push('a second run should go into Beach day (graded) 2: ' + third + ' / ' + list(results + ' 2').join(', '));

    // Save next to the originals instead: each beside its original as
    // name-graded, as before; the choice is kept for next time.
    await win.webContents.executeJavaScript(`document.getElementById('again').click()`);
    await drop(folder);
    await waitFor(`/ by /.test(document.getElementById('video-facts').textContent)`);
    const beside = await win.webContents.executeJavaScript(`(async () => {
      const $ = (id) => document.getElementById(id);
      const box = $('beside');
      box.checked = true;
      box.dispatchEvent(new Event('change', { bubbles: true }));
      const hint = $('where-hint').textContent;
      $('go').click();
      for (let i = 0; i < 100 && !['done', 'failed'].includes($('run').dataset.state); i++) await new Promise((r) => setTimeout(r, 100));
      const out = { hint, where: document.querySelector('#run .k-run-done-where').textContent, reveal: $('reveal').textContent, kept: JSON.parse(localStorage.getItem('justcolor.settings')).beside };
      box.checked = false;
      box.dispatchEvent(new Event('change', { bubbles: true }));
      localStorage.removeItem('justcolor.settings');
      return out;
    })()`);
    const besideMade = list(folder);
    if (beside.where !== 'Saved next to each original' || beside.reveal !== 'Show me the file' || beside.kept !== true || beside.hint !== 'Each one is saved beside its original, as name-graded.') problems.push('Save next to the originals is wrong: ' + JSON.stringify(beside));
    for (const f of ['a-graded 2.mp4', 'sub/b-graded.mp4']) if (!besideMade.includes(f)) problems.push(`${f} was not saved beside its original: ${besideMade.join(', ')}`);
    if (list(results + ' 3').length) problems.push('Save next to the originals should make no results folder: ' + list(results + ' 3').join(', '));

    // Cancel stops a folder run at once: the video being graded is stopped, no
    // half-written result or empty results folder is left, and nothing after
    // it starts.
    await win.webContents.executeJavaScript(`document.getElementById('again').click()`);
    const long = path.join(work, 'Stop me');
    fs.mkdirSync(long);
    for (const n of ['1', '2', '3']) {
      execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30',
        '-t', '40', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', path.join(long, `${n}.mp4`)]);
    }
    await drop(long);
    await waitFor(`/ by /.test(document.getElementById('video-facts').textContent)`);
    const stop = await win.webContents.executeJavaScript(`(async () => {
      const $ = (id) => document.getElementById(id);
      $('go').click();
      for (let i = 0; i < 100 && document.getElementById('run').dataset.state !== 'working'; i++) await new Promise((r) => setTimeout(r, 100));
      await new Promise((r) => setTimeout(r, 1500));
      const before = $('run').dataset.state;
      const t = Date.now();
      $('cancel').click();
      for (let i = 0; i < 100 && $('run').dataset.state !== 'done'; i++) await new Promise((r) => setTimeout(r, 50));
      return { before, state: $('run').dataset.state, ms: Date.now() - t, title: document.querySelector('#run .k-run-done-title').textContent };
    })()`);
    const left = list(work).filter((f) => f.startsWith('Stop me'));
    if (stop.before !== 'working') problems.push('the long folder run had already ended before Cancel: ' + stop.before);
    if (stop.state !== 'done' || stop.ms > 3000) problems.push(`Cancel did not stop the folder run at once: ${stop.state} after ${stop.ms} ms`);
    if (stop.title !== 'Stopped. None of the 3 videos were changed.') problems.push('the stopped line is wrong: ' + stop.title);
    if (left.join(',') !== 'Stop me,Stop me/1.mp4,Stop me/2.mp4,Stop me/3.mp4') problems.push('a stopped run left something behind: ' + left.join(', '));

    // Escape stops a grade and a stopped run says so; the next press carries on
    // with the rest in the same results folder rather than doing them all again;
    // quitting while grading asks first.
    await evalIn(`document.getElementById('again').click()`);
    await drop(long);
    await waitFor(`/ by /.test(document.getElementById('video-facts').textContent)`);
    await evalIn(`document.getElementById('go').click()`);
    const firstDone = await settle(`document.querySelector('#run li[data-q="done"]') && document.querySelector('#run li[data-q="working"]')`, 1800);
    await evalIn(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
    await settle(`document.getElementById('run').dataset.state === 'done'`, 100);
    const escaped = await evalIn(`document.querySelector('#run .k-run-done-title').textContent + ' | ' + document.querySelector('#run .k-run-done-where').textContent`);
    if (!firstDone || !/^Stopped after 1 of 3\./.test(escaped) || !/carry on/.test(escaped)) problems.push('Escape should stop the grade and the card should say what pressing again does: ' + escaped);

    const realBox = dialog.showMessageBox;
    let asked = 0;
    dialog.showMessageBox = async () => { asked += 1; return { response: 0 }; };
    await evalIn(`document.getElementById('go').click()`);
    await settle(`document.getElementById('run').dataset.state === 'working'`, 100);
    await new Promise((r) => setTimeout(r, 800));
    win.close();
    await new Promise((r) => setTimeout(r, 600));
    const stillThere = !win.isDestroyed() && main.isGrading();
    dialog.showMessageBox = realBox;
    if (asked !== 1 || !stillThere) problems.push(`closing the window mid-grade should ask once and keep going: asked ${asked}, still grading ${stillThere}`);
    await evalIn(`document.getElementById('cancel').click()`);
    await settle(`document.getElementById('run').dataset.state === 'done'`, 100);
    await evalIn(`document.getElementById('go').click()`);
    await settle(`document.getElementById('run').dataset.state === 'done' && /^Done/.test(document.querySelector('#run .k-run-done-title').textContent)`, 3000);
    const resumed = list(work).filter((f) => f.startsWith('Stop me (graded)'));
    if (resumed.join(',') !== 'Stop me (graded),Stop me (graded)/1-graded.mp4,Stop me (graded)/2-graded.mp4,Stop me (graded)/3-graded.mp4') problems.push('pressing Grade again after a stop should finish into the same folder, once each: ' + resumed.join(', '));

    // What is noted about one video of several is said on its own row, in full,
    // as the command line says it of each: HDR, and a length nothing can check.
    await evalIn(`document.getElementById('again').click()`);
    const noted = path.join(work, 'Noted');
    fs.mkdirSync(noted);
    makeClip(path.join(noted, '1.mp4'));
    execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25', '-t', '1', '-vf', 'format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc:range=tv',
      '-c:v', 'libx264', path.join(noted, '2.mp4')]);
    // A bare H.264 stream under a video's name has no length or frame count to compare.
    execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25', '-t', '1', '-c:v', 'libx264',
      '-pix_fmt', 'yuv420p', '-f', 'h264', path.join(noted, '3.mp4')]);
    await drop(noted);
    await waitFor(`/ by /.test(document.getElementById('video-facts').textContent)`);
    // No LUT from an earlier check: with one, the LUT does the converting and HDR is not spoken of.
    await evalIn(`(() => { const l = document.getElementById('lut'); if (l.value) { l.value = ''; l.dispatchEvent(new Event('change', { bubbles: true })); } })()`);
    await settle(`!document.getElementById('go').disabled`, 200);
    await evalIn(`document.getElementById('go').click()`);
    await settle(`document.getElementById('run').dataset.state === 'done'`, 600);
    const rowNotes = await evalIn(`[...document.querySelectorAll('#run li')].map((li) => { const n = li.querySelector('.k-q-note'); return n ? { said: n.textContent, cut: n.scrollWidth > n.clientWidth } : null; })`);
    if (rowNotes.length !== 3 || rowNotes[0] !== null || !rowNotes[1] || !/This is HDR video/.test(rowNotes[1].said) || !rowNotes[2] || !/could not be checked/.test(rowNotes[2].said) || rowNotes.some((n) => n && n.cut)) problems.push('each row should say in full what was noted about its video: ' + JSON.stringify(rowNotes));

    /* --- a language switch keeps the person's work ----------------------- */

    // The footer's language menu, then main reloading the window: the videos,
    // the look and format, which video was showing and a finished result must
    // come back through the same path a drop takes, said again in the new language.
    await evalIn(`document.getElementById('again').click()`);
    const swFolder = path.join(work, 'Switch');
    fs.mkdirSync(swFolder);
    for (const n of ['1', '2']) makeClip(path.join(swFolder, `${n}.mp4`));
    await drop(swFolder);
    await waitFor(`/ by /.test(document.getElementById('video-facts').textContent)`);
    await evalIn(`(() => { const l = document.getElementById('look'); l.value = [...l.options].map((o) => o.value).pop(); l.dispatchEvent(new Event('change', { bubbles: true })); document.getElementById('next').click(); })()`);
    await settle(`document.getElementById('video-count').textContent === '2 of 2' && / by /.test(document.getElementById('video-facts').textContent)`, 100);
    await evalIn(`document.getElementById('go').click()`);
    await settle(`document.getElementById('run').dataset.state === 'done'`, 1800);
    const swBefore = await evalIn(`(() => ({ look: document.getElementById('look').value, count: document.getElementById('video-count').textContent, where: (document.querySelector('#run .k-run-done-where') || {}).textContent, title: (document.querySelector('#run .k-run-done-title') || {}).textContent }))()`);
    // Picked through the footer's language button, as a person does.
    await evalIn(`window.localStorage.removeItem('kit.settings'); document.getElementById('language').click()`);
    await evalIn(`document.querySelector('.k-menu [data-value="es"]').click()`);
    // One look per call, from outside the page: a loop inside the page is lost with it when main reloads the window.
    for (let i = 0; i < 200; i++) {
      try { if (await evalIn(`(() => { try { return document.documentElement.lang === 'es' && document.getElementById('run').dataset.state === 'done'; } catch (e) { return false; } })()`)) break; } catch (e) { /* page between loads */ }
      await new Promise((r) => setTimeout(r, 100));
    }
    const swAfter = await evalIn(`(() => ({ lang: document.documentElement.lang, look: document.getElementById('look').value, count: document.getElementById('video-count').textContent, where: (document.querySelector('#run .k-run-done-where') || {}).textContent, title: (document.querySelector('#run .k-run-done-title') || {}).textContent, editor: !document.getElementById('editor').hidden, reveal: !document.getElementById('reveal').hidden }))()`);
    if (swAfter.lang !== 'es') problems.push('the language switch did not reload the window in the language picked: ' + JSON.stringify(swAfter));
    else if (!swAfter.editor || swAfter.look !== swBefore.look || !swAfter.reveal) problems.push('switching language dropped the work: ' + JSON.stringify({ swBefore, swAfter }));
    else {
      // The finished card is said again in the new language, from the facts kept.
      const es = require('../src/renderer/strings.js').es   // every sentence the window says, the kit's shared ones too;
      const wantCount = String(es['{index} of {count}'] || '').replace('{index}', '2').replace('{count}', '2');
      if (swAfter.count !== wantCount) problems.push('the video count should be said in Spanish and still be the second of two: ' + JSON.stringify({ wantCount, swAfter }));
      const wantTitle = String(es['Done. {graded} graded.'] || '').replace('{graded}', '2');
      if (swAfter.title !== wantTitle) problems.push('the finished card should say its title in Spanish after the switch: ' + JSON.stringify({ wantTitle, swAfter }));
      if (!/Switch \(graded\)/.test(String(swAfter.where)) || swAfter.where === swBefore.where) problems.push('the finished card should say where it was saved in Spanish after the switch: ' + JSON.stringify({ swBefore, swAfter }));
    }
    await evalIn(`window.localStorage.removeItem('kit.settings')`);

    if (shot) fs.writeFileSync(shot.replace(/(\.png)?$/, '-editor.png'), (await win.webContents.capturePage()).toPNG());
    await checkYourTurn(win, makeClip);
    tidy(work);
  }

  if (shot) fs.writeFileSync(shot, (await win.webContents.capturePage()).toPNG());

  console.log(problems.length
    ? 'PROBLEMS:\n  ' + problems.join('\n  ')
    : 'window ok: ' + JSON.stringify(checks));
  app.exit(problems.length ? 1 : 0);
});

setTimeout(() => { console.error('timed out'); app.exit(2); }, 420000);
