'use strict';
process.env.KIT_NO_EXTERNAL = '1';   // never the person's real browser: the kit's guard records every external open instead
const { fitCheck } = require('../scripts/kit/window-test.cjs');   // before main: this is what puts the guard in

/*
 * The open choices as the window shows and obeys them (SWITCHES.md).
 *
 *   node scripts/kit/electron.cjs test/switches-window.test.cjs [screenshot folder]
 *
 *   cast strength   the select, its default, what Fit to this footage does with
 *                   each side, and that the choice is kept
 *   grain size      the line that says how big the file can come to, the tick
 *                   that lifts the cap, and what main writes for each side
 *   lossless        the constant in src/switches.js: shown, or hidden with a
 *                   stored choice ignored, and what main writes for each side
 *
 * Main is required in this process, so the constant is flipped on the same
 * module object main reads, and on the window's own copy of it.
 */

const { app, BrowserWindow } = require('electron');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'justcolor-switches-profile-'));
app.setPath('userData', profile);
process.on('exit', () => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* left for the system's temp clean-up */ } });
process.on('unhandledRejection', (err) => { console.error('\n  switches window test: ' + ((err && err.stack) || err)); app.exit(1); });

process.env.JUST_TEST_NO_WINDOW = '1';
const main = require('../src/main.cjs');
if (!require('electron').shell.openExternal.kitGuard) throw new Error('shell.openExternal is not guarded');
const { dress } = require('../src/kit/window.cjs');
const switches = require('../src/switches.js');
const binaries = require('../src/kit/binaries.cjs');
main.registerHandlers();

const ROOT = path.join(__dirname, '..');
const RENDERER = path.join(ROOT, 'src', 'renderer');
// The folder for screenshots, if one is given after this file's name; switches
// such as --no-sandbox may come before it, so its place in argv is not fixed.
const shots = (() => {
  const at = process.argv.findIndex((a) => /(^|[\\/])switches-window\.test\.cjs$/.test(a));
  const next = at >= 0 ? process.argv[at + 1] : undefined;
  return next && !next.startsWith('-') ? next : undefined;
})();
const problems = [];

let FFMPEG = null;
let FFPROBE = null;
try {
  FFMPEG = binaries.binary('ffmpeg', { root: path.join(__dirname, '..'), allowPath: true });
  FFPROBE = binaries.binary('ffprobe', { root: path.join(__dirname, '..'), allowPath: true });
} catch (err) { /* skipped below */ }

app.on('window-all-closed', () => {});

app.whenReady().then(async () => {
  main.serveMedia();
  if (!FFMPEG) {
    console.log('switches window test skipped: no ffmpeg, so there is no clip to open');
    return app.exit(0);
  }
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'justcolor-switches-window-'));
  // A strong orange picture with some range, BT.709, 3 seconds.
  const clip = path.join(work, 'sunset.mp4');
  execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i',
    'gradients=s=640x360:r=25:d=3:speed=0.02:nb_colors=5:c0=0x181818:c1=0xe8e8e8:c2=0x606060:c3=0xa0a0a0:c4=0x303030:seed=3,format=gray,format=gbrp,colorchannelmixer=rr=1.0:gg=0.82:bb=0.58,noise=alls=12:allf=t,format=yuv420p',
    '-c:v', 'libx264', '-b:v', '1M', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', clip]);

  const win = new BrowserWindow({ ...main.WINDOW_OPTIONS, show: false, webPreferences: { ...main.WINDOW_OPTIONS.webPreferences, offscreen: true } });
  dress(win);
  main.guardClose(win);
  win.webContents.on('console-message', (...received) => {
    const first = received[0];
    const detail = first && typeof first === 'object' && 'level' in first ? first : { level: received[1], message: received[2] };
    const level = String(detail.level);
    if (/Content Security Policy/i.test(String(detail.message))) problems.push('the policy blocked something: ' + detail.message);
    else if (level === 'error' || level === 'warning' || Number(level) >= 2) problems.push('console: ' + detail.message);
  });
  win.webContents.on('preload-error', (_e, file, err) => problems.push(`preload ${file}: ${err.message}`));
  await win.loadFile(path.join(RENDERER, 'index.html'));
  await new Promise((r) => setTimeout(r, 1000));

  const evalIn = (code) => win.webContents.executeJavaScript(code);
  const settle = (expr, tries = 150) => evalIn(`(async () => { for (let i = 0; i < ${tries} && !(${expr}); i++) await new Promise((r) => setTimeout(r, 100)); return !!(${expr}); })()`);
  const openTab = (tab) => evalIn(`document.getElementById('side-tabs-${tab}')?.click()`);
  const snap = async (name, tab) => { if (shots) {
    if (tab) await openTab(tab);
    await new Promise((r) => setTimeout(r, 150)); fs.mkdirSync(shots, { recursive: true }); fs.writeFileSync(path.join(shots, name + '.png'), (await win.webContents.capturePage()).toPNG()); } };
  const change = (id, value) => evalIn(`(() => { const el = document.getElementById(${JSON.stringify(id)}); if (el.type === 'checkbox') el.checked = ${JSON.stringify(value)}; else el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const text = (id) => evalIn(`document.getElementById(${JSON.stringify(id)}).textContent`);

  // The same drop a person makes.
  const cdp = win.webContents.debugger;
  cdp.attach('1.3');
  for (const type of ['dragEnter', 'dragOver', 'drop']) {
    await cdp.sendCommand('Input.dispatchDragEvent', { type, x: 360, y: 300, data: { items: [], files: [clip], dragOperationsMask: 1 } });
  }
  cdp.detach();
  if (!await settle(`/ by /.test(document.getElementById('video-facts').textContent)`)) problems.push('the clip never opened');

  /* --- the settings fit, in tabs ----------------------------------------- */

  // From the walk: a settings panel that scrolls hides what is under the
  // fold. Each tab's panel has to fit whole with Grade it in view, at the size
  // the window opens at and at the smallest it can be made (the minimum width
  // keeps it in two columns; under 901 the kit's one column scrolls as a page).
  // Measured at the fullest each panel gets: the grain look's size line, the
  // folder's where line and the lossless control all showing.
  await change('look', 'grain');
  await evalIn(`document.getElementById('where-field').hidden = false; document.getElementById('video-nav').hidden = false; document.getElementById('video-count').textContent = '1 of 14'`);
  const tabNames = await evalIn(`[...document.querySelectorAll('#side-tabs [role=tab]')].map((b) => b.dataset.value)`);
  if (tabNames.join() !== 'colour,look,save') problems.push('the settings should be three tabs, colour, look and save: ' + tabNames.join());
  for (const [w, h] of [[main.WINDOW_OPTIONS.width, main.WINDOW_OPTIONS.height], [main.WINDOW_OPTIONS.width, main.WINDOW_OPTIONS.minHeight], [main.WINDOW_OPTIONS.minWidth, main.WINDOW_OPTIONS.minHeight]]) {
    win.setContentSize(w, h);
    await new Promise((r) => setTimeout(r, 300));
    for (const tab of tabNames.length ? tabNames : ['(no tabs)']) {
      await openTab(tab);
      const m = await evalIn(`(() => {
        const box = document.querySelector('.k-side-settings');
        const left = document.querySelector('.k-studio-main');
        const shown = [...document.querySelectorAll('.k-side-settings [role=tabpanel]')].filter((p) => !p.hidden).map((p) => p.id);
        const go = document.getElementById('go').getBoundingClientRect();
        return { shown, client: box.clientHeight, scroll: box.scrollHeight, leftClient: left.clientHeight, leftScroll: left.scrollHeight, go: Math.round(go.bottom), tall: innerHeight };
      })()`);
      if (m.shown.join() !== 'panel-' + tab) problems.push(`${w}x${h} ${tab}: only its own panel should show: ${m.shown.join()}`);
      if (m.scroll > m.client + 1) problems.push(`${w}x${h} ${tab}: the settings scroll (${m.client} of ${m.scroll} pixels in view)`);
      if (m.leftScroll > m.leftClient + 1) problems.push(`${w}x${h} ${tab}: the picture and sliders scroll (${m.leftClient} of ${m.leftScroll} pixels in view)`);
      if (m.go > m.tall) problems.push(`${w}x${h} ${tab}: Grade it is below the window (${m.go} of ${m.tall})`);
    }
  }
  win.setContentSize(main.WINDOW_OPTIONS.width, main.WINDOW_OPTIONS.height);
  // The kit's own measure of the same (every tool's window test runs it).
  problems.push(...await fitCheck(win, [[main.WINDOW_OPTIONS.width, main.WINDOW_OPTIONS.height], [main.WINDOW_OPTIONS.width, main.WINDOW_OPTIONS.minHeight], [main.WINDOW_OPTIONS.minWidth, main.WINDOW_OPTIONS.minHeight]]));
  // The least window is the two-column studio, never the one-column page.
  win.setContentSize(main.WINDOW_OPTIONS.minWidth, main.WINDOW_OPTIONS.minHeight);
  await new Promise((r) => setTimeout(r, 300));
  const leastLayout = await evalIn(`({ oneColumn: matchMedia('(max-width: 900px)').matches, tabsTop: Math.round(document.getElementById('side-tabs').getBoundingClientRect().top), tall: innerHeight })`);
  if (leastLayout.oneColumn || leastLayout.tabsTop > leastLayout.tall) problems.push('at the least window the settings tabs should be in view in two columns: ' + JSON.stringify(leastLayout));
  win.setContentSize(main.WINDOW_OPTIONS.width, main.WINDOW_OPTIONS.height);
  // While a run shows there is no tab for it: the card stands under Grade it
  // and is wholly in view. Measured with a folder's long queue, done, and
  // failed, at both sizes.
  const sizes = [[main.WINDOW_OPTIONS.width, main.WINDOW_OPTIONS.height], [main.WINDOW_OPTIONS.width, main.WINDOW_OPTIONS.minHeight]];
  const rows = JSON.stringify(Array.from({ length: 14 }, (_, i) => ({ name: `clip-${i + 1}.mp4`, state: i < 6 ? 'done' : i === 6 ? 'now' : 'waiting' })));
  const snapRun = async (name) => { if (process.env.KIT_DONE_SHOTS) {
    fs.mkdirSync(process.env.KIT_DONE_SHOTS, { recursive: true });
    fs.writeFileSync(path.join(process.env.KIT_DONE_SHOTS, name + '.png'), (await win.webContents.capturePage()).toPNG()); } };
  if (process.env.KIT_DONE_SHOTS) for (const [w, h] of sizes) { win.setContentSize(w, h); await new Promise((r) => setTimeout(r, 400)); await snapRun(`justcolor-file-${h}`); }
  for (const [state, code] of [
    ['working', `run.working({ what: 'Grading', count: '7 of 14', fraction: 0.45, file: 'clip-7.mp4' }); run.queue(${rows});`],
    ['done', `run.done({ title: 'Done. Graded.', detail: '14 videos', where: '/tmp/Holiday (graded)' });`],
    ['failed', `run.reset(); run.failed('The folder it was saving to is gone.');`],
  ]) {
    await evalIn(`(() => { ${code} })()`);
    for (const [w, h] of sizes) {
      win.setContentSize(w, h);
      await new Promise((r) => setTimeout(r, 700));
      // the tool brings the card into view when it comes up; a resize after that is the test's own
      await evalIn(`document.getElementById('run').scrollIntoView({ block: 'nearest' })`);
      const at = await evalIn(`(() => {
        const go = document.getElementById('go').getBoundingClientRect(), card = document.getElementById('run').getBoundingClientRect();
        return { tab: !!document.querySelector('#side-tabs [data-value="k-run"]'), under: card.top >= go.bottom - 1, inView: card.top >= 0 && card.bottom <= innerHeight + 1, card: [Math.round(card.top), Math.round(card.bottom)], tall: innerHeight };
      })()`);
      if (at.tab) problems.push(`${state} ${w}x${h}: there should be no run tab`);
      if (!at.under) problems.push(`${state} ${w}x${h}: the card should be under Grade it: ${JSON.stringify(at)}`);
      if (!at.inView) problems.push(`${state} ${w}x${h}: the card should be wholly in view: ${JSON.stringify(at)}`);
      for (const p of await fitCheck(win, [[w, h]])) problems.push(`${state} ${w}x${h}: ${p}`);
      if (state === 'done') await snapRun(`justcolor-done-${h}`);
    }
  }
  await evalIn(`run.reset()`);
  await new Promise((r) => setTimeout(r, 200));
  const atIdle = await evalIn(`[...document.querySelectorAll('#side-tabs [role=tab]')].map((b) => b.dataset.value).join()`);
  if (atIdle !== 'colour,look,save') problems.push('back at idle the tabs should be colour, look and save: ' + atIdle);
  win.setContentSize(main.WINDOW_OPTIONS.width, main.WINDOW_OPTIONS.height);
  // A LUT error said while another tab is open brings its own tab forward.
  await openTab('save');
  await evalIn(`typeof failLut === 'function' && failLut('test'); undefined`);
  const lutTab = await evalIn(`({ open: !document.getElementById('panel-colour')?.hidden, focus: document.activeElement && document.activeElement.id })`);
  if (!lutTab.open || lutTab.focus !== 'lut-error') problems.push('a LUT error should open the colour tab and take focus: ' + JSON.stringify(lutTab));
  await evalIn(`typeof failLut === 'function' && failLut(''); document.getElementById('where-field').hidden = true; document.getElementById('video-nav').hidden = true; undefined`);
  await change('look', 'none');
  await openTab('colour');

  /* --- cast strength ---------------------------------------------------- */

  const cast = await evalIn(`(() => {
    const el = document.getElementById('cast');
    return { values: [...el.options].map((o) => o.value), labels: [...el.options].map((o) => o.textContent), value: el.value, label: document.querySelector('label[for=cast]').textContent };
  })()`);
  if (JSON.stringify(cast.values) !== '["gently","fully"]') problems.push('the cast select should offer gently, the default, then fully: ' + JSON.stringify(cast));
  if (cast.value !== switches.castStrength) problems.push(`the cast select should start on the constant (${switches.castStrength}): ${cast.value}`);
  if (cast.label !== 'How strongly to correct colour' || cast.labels.join('/') !== 'Gently/Fully') problems.push('the cast words are wrong: ' + JSON.stringify(cast));

  const fit = async () => {
    await evalIn(`document.getElementById('auto').click()`);
    await settle(`/^Fitted/.test(document.getElementById('auto-note').textContent)`, 60);
    return Number(await evalIn(`document.getElementById('s-temperature').value`));
  };
  await change('cast', 'fully');
  const full = await fit();
  await change('cast', 'gently');
  const gentle = await fit();
  const read = await evalIn(`state.measurements.cast && state.measurements.cast.sliders`);
  if (!read) problems.push('the clip was measured with no estimate of its colour');
  else if (full !== read.fully.temperature || gentle !== read.gently.temperature) problems.push(`Fit should follow the estimate at each strength: ${full} and ${gentle} against ${JSON.stringify(read)}`);
  const kept = await evalIn(`localStorage.getItem('justcolor.settings')`);
  if (!/"cast":"gently"/.test(String(kept))) problems.push('the cast choice was not kept: ' + kept);
  const gentleNote = await text('cast-note');
  await change('cast', 'fully');
  const castNote = await text('cast-note');
  if (!/about half/.test(gentleNote) || !/all of a colour cast/.test(castNote)) problems.push('the cast note does not follow the choice: ' + JSON.stringify([gentleNote, castNote]));
  await evalIn(`document.getElementById('auto').click()`);
  await snap('editor-dark');

  /* --- grain size -------------------------------------------------------- */

  const hiddenAtFirst = await evalIn(`document.getElementById('size-note').hidden`);
  if (!hiddenAtFirst) problems.push('the size line should only show for the grain look');
  await change('look', 'grain');
  const capped = await evalIn(`({ hidden: document.getElementById('size-note').hidden, text: document.getElementById('size-note').textContent })`);
  if (capped.hidden || !/held to at most about \d+ MB/.test(capped.text)) problems.push('the grain look should say how big the file can come to: ' + JSON.stringify(capped));
  await change('full-grain', true);
  const lifted = await text('size-note');
  if (!/not held to any size/.test(lifted)) problems.push('ticking full quality should say the size is not held: ' + lifted);
  await snap('tab-look-grain-full-dark', 'look');
  await change('full-grain', false);
  await snap('tab-look-grain-capped-dark', 'look');
  await change('look', 'vhs');
  if (!await evalIn(`document.getElementById('size-note').hidden`)) problems.push('the size line should be gone for another look');
  await change('look', 'grain');

  // What main writes, for each side, through the window's own bridge.
  const probeOf = (file) => JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=profile,bit_rate:format=bit_rate', '-of', 'json', file]).toString());
  const gradeTo = async (name, options, look = 'none') => {
    const out = path.join(work, name + '.mp4');
    const r = await evalIn(`(async () => { const j = { ...job(), look: ${JSON.stringify(look)} }; return await window.justcolor.grade(j, ${JSON.stringify(out)}, ${JSON.stringify(options)}); })()`);
    if (!r.ok) problems.push(`${name}: the grade failed: ${r.error}`);
    return out;
  };
  // The cap is on the video stream (-maxrate), so that is what is measured,
  // not the file, which also counts the copied sound and the container.
  const rate = (file) => Number(probeOf(file).streams[0].bit_rate);
  const cappedOut = await gradeTo('grain-capped', {}, 'grain');
  const fullOut = await gradeTo('grain-full', { fullGrain: true }, 'grain');
  if (fs.existsSync(cappedOut) && fs.existsSync(fullOut)) {
    // Held to what the size line promises: the 4 Mbps floor, plus the one
    // second of the encoder's buffer a file can run over before the ceiling
    // bites (plan.sizeLimit), which on a short clip is a good part of it.
    const seconds = Number(JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'json', cappedOut]).toString()).format.duration);
    const promised = 4_000_000 * (seconds + 1) / seconds;
    if (!(rate(cappedOut) <= promised)) problems.push(`the capped grain should be held to the floor (4 Mbps) and one second of buffer (${Math.round(promised)} over ${seconds}s): ${rate(cappedOut)}`);
    if (!(rate(fullOut) > rate(cappedOut) * 1.3)) problems.push(`the full grain should be bigger than the capped one: ${rate(fullOut)} against ${rate(cappedOut)}`);
  }

  /* --- the lossless control ---------------------------------------------- */

  const shown = await evalIn(`({ hidden: document.getElementById('lossless-field').hidden, constant: switches.windowLossless })`);
  if (shown.hidden || shown.constant !== true) problems.push('with the constant on, the lossless control should be there: ' + JSON.stringify(shown));
  const warn = await evalIn(`document.querySelector('#lossless-field .hint').textContent`);
  if (!/bigger/.test(warn) || !/some players will not open it/.test(warn)) problems.push('the lossless control must carry the file size warning: ' + warn);
  await change('lossless', true);
  const kept2 = await evalIn(`localStorage.getItem('justcolor.settings')`);
  if (!/"lossless":true/.test(String(kept2))) problems.push('the lossless choice was not kept: ' + kept2);
  const sizeNoteWhenLossless = await evalIn(`document.getElementById('size-note').hidden`);
  if (!sizeNoteWhenLossless) problems.push('lossless is not held to a bitrate, so the grain size line should be gone');
  await snap('tab-save-lossless-dark', 'save');

  const lossy = await gradeTo('plain', {});
  const lossless = await gradeTo('lossless', { lossless: true });
  const profile = (f) => String(probeOf(f).streams[0].profile);
  if (/4:4:4/.test(profile(lossy))) problems.push('a normal grade should not be lossless: ' + profile(lossy));
  if (!/4:4:4/.test(profile(lossless))) problems.push('lossless asked for and on should write a lossless stream: ' + profile(lossless));

  // The other side of the constant: main refuses what the window no longer offers.
  switches.windowLossless = false;
  const refused = await gradeTo('lossless-off', { lossless: true });
  if (/4:4:4/.test(profile(refused))) problems.push('with the constant off, main must not write lossless even if asked: ' + profile(refused));
  await evalIn(`switches.windowLossless = false; buildChoices();`);
  const gone = await evalIn(`({ hidden: document.getElementById('lossless-field').hidden, honoured: lossless_() })`);
  if (!gone.hidden) problems.push('with the constant off, the lossless control should be hidden');
  if (gone.honoured) problems.push('with the constant off, a stored lossless choice must not be obeyed unseen');
  await snap('tab-save-lossless-hidden-dark', 'save');
  switches.windowLossless = true;
  await evalIn(`switches.windowLossless = true; buildChoices();`);
  const back = await evalIn(`!document.getElementById('lossless-field').hidden`);
  if (!back) problems.push('with the constant back on, the lossless control should return');

  try { fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* the system's temp clean-up */ }
  console.log(problems.length ? 'PROBLEMS:\n  ' + problems.join('\n  ') : `switches window ok: cast ${full} fully, ${gentle} gently`);
  app.exit(problems.length ? 1 : 0);
});

setTimeout(() => { console.error('timed out'); app.exit(2); }, 240000);
