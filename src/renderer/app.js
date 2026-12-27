'use strict';

/*
 * The window.
 *
 * This file has no arithmetic in it, and that is the rule it is written to
 * rather than a happy accident. Color is the one place in this family of
 * tools where the same transform genuinely exists twice, as an ffmpeg filter
 * chain for the export and as a fragment shader for the preview, and the only
 * thing keeping those two honest is that neither of them decides anything.
 * plan.js turns the sliders into gains, lifts, gammas and a curve. engine.cjs
 * prints those numbers into ffmpeg arguments. preview.js loads the same
 * numbers into uniforms. A page that worked out a response curve of its own to
 * position a slider would be a third implementation, and it would be the one
 * nobody tested.
 *
 * So everything here is state, wiring and words. The seven sliders are built
 * from plan.SLIDERS, the looks from plan.LOOKS and the formats from
 * plan.OUTPUT_FORMATS, so a control cannot exist that the export does not know
 * about, and a control cannot go missing when one is added.
 *
 * The bridge is window.justcolor, from src/preload.cjs. There is no node
 * here, no require, no fetch.
 */

const api = window.justcolor;
const plan = window.JustColorPlan;
const switches = window.JustColorSwitches;
const preview = window.JustColorPreview;

const $ = (id) => document.getElementById(id);

// The language first, before anything shows a word: main is told it (so its
// pickers and messages follow). reload: a page cannot reload itself here
// (every navigation is refused), so main reloads the window. keep: told just
// before it does, so what was chosen, how it was set up and a finished result
// are put back in the new language.
Kit.languages({ tell: api.language, mistake: api.translationMistake, busy: () => state.busy, reload: api.reloadWindow, keep: () => keepForSwitch() });
// What plan.js and the kit's parts say to a person goes through the window's words too.
plan.useWords(Kit);
const { t, tn } = Kit;

/* --- what is currently being asked for ---------------------------------- */

/*
 * One object, and the shape of it is the job object plan.js and engine.cjs
 * already take. It is not translated on the way out: what is held here is what
 * gets handed to the exporter and to the shader, which is the whole reason the
 * two can be relied on to be describing the same picture.
 */
const state = {
  video: null,
  measurements: null,
  lut: null,
  lutText: null,
  luts: [],
  grade: { ...plan.DEFAULT_GRADE },
  look: plan.DEFAULT_LOOK,
  format: plan.DEFAULT_FORMAT,
  comparing: false,
  busy: false,
  // A video is being opened and measured, a Grade it press is being set up (the
  // Save window is open), and whether the sliders were moved by hand since they
  // were last fitted: a new LUT refits only sliders nobody touched.
  measuring: false,
  starting: false,
  touched: false,
  // A folder run that was stopped part way, so that pressing Grade again carries
  // on with the rest into the same results folder instead of starting over.
  stopped: null,
  outPath: null,
  // What came in: one video, several, or a folder's worth, in the order a file
  // browser lists them (from main's gather). The one on screen is videos[index];
  // the grade, the LUT, the look and the format go on all of them.
  videos: [],
  index: 0,
  folderName: null,
};

// A folder's results go into a new folder beside it ("Holiday (graded)")
// unless Save next to the originals instead is ticked (decided 2026-11-20).
// Three more kept settings: how strongly the fit corrects a colour cast, and
// the two output choices (Film look and Save tabs). Their defaults are switches.js's.
const settings = Kit.store('justcolor', { beside: false, cast: switches.castStrength, fullGrain: switches.grainSize === 'full', lossless: false });
const carried = Kit.store('justcolor-carry', { carry: {} });   // across a language switch, once
let lastPaths = [];   // what the person last chose or dropped, as it came in
let lastDone = null;  // the finished card on screen, if one is
let runNo = 0;       // each press of Grade it, so main picks a folder's results folder once per run
let stopping = false;

/* --- the kit's parts ---------------------------------------------------- */

// The kinds of video the picker takes, listed as the window's language lists.
const videoKinds = new Intl.ListFormat(Kit.lang === 'en' ? 'en-GB' : Kit.lang, { type: 'conjunction' })
  .format(api.videoKinds.map((e) => (e === 'webm' ? 'WebM' : e.toUpperCase())));

// Option A: nothing but the drop zone until a video is in.
const start = Kit.start($('start'), {
  name: 'Just Color',
  version: api.version,
  line: t('Make a video look right. Convert it, grade it, give it a look.'),
  icon: 'colour',
  say: t('Drop videos or a folder here'),
  choose: t('Choose videos'),
  takes: t('{kinds}: one, several, or a folder of them. They are only ever read.', { kinds: videoKinds }),
  onChoose: () => browse(),
  // Windows and Linux pickers take files or folders, never both in one, so
  // there a folder has a button of its own. A Mac's picker takes either.
  also: api.folderButton ? { label: t('Choose a folder'), onClick: () => chooseFolder() } : null,
  skill: {
    copy: () => api.skillText(),
    about: () => api.openHowItWorks(),
  },
  // No onDrop here: the veil takes a drop anywhere in the window, the drop
  // zone included, so a drop on the zone is not taken twice.
});
start.buttons.choose.id = 'browse';
if (start.buttons.also) start.buttons.also.id = 'browse-folder';

// Exporting, done and failed: the kit's run part, under the main button.
let runWas = 'idle';
const run = Kit.run($('run'), {
  onCancel: () => stop(),
  onReveal: () => { if (state.outPath) api.revealFile(state.outPath); },
  onAgain: () => { startAgain(); start.error(''); },
  onRetry: () => $('go').click(),
  // a card that comes up is brought into view (the side scrolls while it shows)
  onState: (st) => { if (st !== runWas && st !== 'idle') setTimeout(() => $('run').scrollIntoView({ block: 'nearest' }), 0); runWas = st; },
});
run.buttons.cancel.id = 'cancel';
run.buttons.reveal.id = 'reveal';
run.buttons.again.id = 'again';
run.buttons.retry.id = 'retry';

Kit.footer(document.querySelector('footer'), {
  onSite: () => api.openSite(),
  onLicences: () => api.openLicences(),
});
Kit.icons();
// Opened by a flow for one step: files handed in take the dropped-file path, a bar says where
// this is, and Done and Skip answer (the kit's turn part). Outside a flow it does nothing.
const belt = Kit.turn({ bridge: api.turn, onFiles: (paths) => intake(paths) });

/** The job, in exactly the form the engine and the shader both take. */
function job() {
  return {
    video: state.video,
    lut: state.lut,
    grade: state.grade,
    look: state.look,
    output: { dir: null, format: state.format, path: null },
  };
}

/*
 * The same job with nothing done to it, for the compare button.
 *
 * The LUT is dropped here as well as the grade, because "as shot" has to mean
 * the file as recorded. A comparison against the converted picture would be
 * comparing a grade against a grade, and on log footage the LUT is by far the
 * larger of the two changes.
 */
function asShotJob() {
  return { video: state.video, lut: null, grade: null, look: 'none', output: job().output };
}

/* --- the preview -------------------------------------------------------- */

const video = $('video');
const canvas = $('preview');
let gl = null;

function startPreview() {
  gl = new preview.PreviewRenderer(canvas, video);
  if (!gl.ok) {
    // A machine without WebGL2 still gets a usable app: the video plays
    // ungraded underneath, and the note sits on the frame itself, where it
    // stays, rather than leaving somebody to wonder why the sliders do
    // nothing. The export is completely unaffected: it never went near the
    // graphics card.
    canvas.hidden = true;
    $('frame-note').textContent = t('This machine has no WebGL2, so the picture above is the footage as shot rather than the grade. Everything still exports exactly as described.');
    $('frame-note').hidden = false;
    return;
  }
  requestAnimationFrame(tick);
}

/*
 * Resize the drawing buffer to the element, at the screen's real pixel
 * density, and only when it has actually changed.
 *
 * Assigning to canvas.width reallocates the buffer and clears it, so doing it
 * every frame is both a stutter and a flash. The comparison is what makes the
 * animation loop cheap enough to run continuously, which is what makes a
 * slider feel attached to the picture.
 */
function sizeCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(canvas.clientWidth * dpr);
  const h = Math.round(canvas.clientHeight * dpr);
  if (w && h && (canvas.width !== w || canvas.height !== h)) {
    canvas.width = w;
    canvas.height = h;
  }
}

/*
 * Drawn only when something has changed: a slider, the frame, the size, the
 * playhead, or the video playing. Drawing sixty times a second of a still
 * picture is free on a graphics card and not on a machine that draws it in
 * software, where it kept the whole window from answering (it read as the app
 * freezing for half a minute after a video was opened).
 */
let drawn = '';
function tick() {
  requestAnimationFrame(tick);
  if (!gl || !gl.ok || !state.video) return;
  sizeCanvas();
  const wanted = state.comparing ? asShotJob() : job();
  const sig = JSON.stringify([wanted, state.measurements, video.currentTime, video.readyState, canvas.width, canvas.height, state.lutText ? 1 : 0, state.comparing]);
  if (video.paused && sig === drawn) return;
  drawn = sig;
  gl.draw(wanted, state.measurements, video.currentTime, video, 'contain');
  if (!video.paused) syncScrub();
}

/*
 * Load the LUT onto the card, or take it off.
 *
 * The text comes from main rather than being read here, because the page has
 * no filesystem and is not going to grow one. A cube that will not parse
 * leaves the preview unconverted and says so, rather than silently drawing
 * something that is not what will be exported: ffmpeg would still apply the
 * file, so a quietly ungraded preview would be a lie about the output.
 */
async function loadLutTexture() {
  try {
    state.lutText = state.lut ? await api.readLut(state.lut) : null;
  } catch (err) {
    state.lutText = null;
  }
  if (!gl || !gl.ok) return;
  const ok = gl.setLut(state.lutText);
  if (state.lut && !ok) {
    note(t('That .cube could not be read, so the preview is showing the footage unconverted. ffmpeg may still accept it, in which case the export and this will not agree.'));
  }
}

/* --- words -------------------------------------------------------------- */

function note(text) {
  const el = $('notes');
  el.textContent = text || '';
  el.hidden = !text;
}

/*
 * An error, said where it can be seen and heard: it is an alert, and focus goes
 * to it, so somebody working by keyboard or a screen reader is told at once
 * rather than left on a button that seems to have done nothing. fail() is the
 * one under Grade it; failLut() is the one beside the LUT control.
 */
function say(el, text) {
  el.textContent = text || '';
  el.hidden = !text;
  if (text) {
    sideTabs.reveal(el);
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
}
function fail(text) { say($('error'), text); }
function failLut(text) { say($('lut-error'), text); }

// ipcRenderer.invoke wraps a handler's error as "Error invoking remote
// method 'x': Error: <message>"; only the message is ours to show.
function plainError(err) {
  const text = String((err && err.message) || err || '');
  return text.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '');
}

/*
 * The job has changed, so "Graded." no longer describes it. Left up, the card
 * from the last export read as the result of what is now on screen.
 */
function stale() {
  if ($('run').dataset.state === 'done') run.reset();
}

function clock(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/*
 * Everything plan.js has to say about the job as it stands.
 *
 * Warnings only: an error would have stopped the export anyway and is shown
 * against the button instead. This is where the LUT and automatic grade trap
 * would surface if it were ever reintroduced, and where "there is no range in
 * this footage" arrives before somebody stretches it and wonders why it is
 * noisy.
 */
function showProblems() {
  const problems = plan.validate(job(), state.measurements || {});
  const warnings = problems.filter((p) => p.level !== 'error').map((p) => p.message);
  note(warnings.join(' '));
}

/* --- building the controls out of plan.js ------------------------------- */

// What each slider is for, in the words somebody turning it would use. The
// list of sliders is plan.js's; only the sentences are the window's.
const SLIDER_WORDS = {
  exposure: t('Brighter or darker, through the midtones. Press 0 or Delete to put it back to 0.'),
  contrast: t('How far apart the darks and the lights sit. Press 0 or Delete to put it back to 0.'),
  temperature: t('Warmer towards orange, cooler towards blue. Press 0 or Delete to put it back to 0.'),
  tint: t('Green against magenta, for light that is neither warm nor cool. Press 0 or Delete to put it back to 0.'),
  saturation: t('How much color there is. Press 0 or Delete to put it back to 0.'),
  highlights: t('The bright end of the picture, without moving the rest. Press 0 or Delete to put it back to 0.'),
  shadows: t('The dark end, lifted off black or pushed into it. Press 0 or Delete to put it back to 0.'),
};
const SLIDER_NAMES = {
  exposure: t('Exposure'),
  contrast: t('Contrast'),
  temperature: t('Temperature'),
  tint: t('Tint'),
  saturation: t('Saturation'),
  highlights: t('Highlights'),
  shadows: t('Shadows'),
};
// The film looks' names, in the window's language (the list is plan.js's).
const LOOK_NAMES = {
  none: t('As shot'),
  vhs: t('VHS tape'),
  grain: t('Film grain'),
};

// A slider around zero: a signed pill, and a double click puts it back.
function bipolar(root, { min, max, title, onChange }) {
  root.classList.add('bipolar');
  const r = document.createElement('input');
  r.type = 'range'; r.min = min; r.max = max; r.step = 1; r.value = 0;
  r.title = title;
  const pill = document.createElement('span'); pill.className = 'pill';
  const show = () => { const v = Number(r.value); pill.textContent = v > 0 ? `+${v}` : String(v); };
  r.addEventListener('input', () => { show(); onChange(Number(r.value)); });
  r.addEventListener('dblclick', () => { r.value = 0; show(); onChange(0); });
  root.append(r, pill);
  show();
  return { set: (v) => { r.value = v; show(); } };
}

function buildSliders() {
  const host = $('sliders');
  host.replaceChildren();
  for (const name of plan.SLIDERS) {
    const cell = document.createElement('div');
    cell.className = 'slider';

    const label = document.createElement('label');
    label.htmlFor = `s-${name}`;
    label.textContent = SLIDER_NAMES[name];

    const body = document.createElement('div');
    cell.append(label, body);
    host.append(cell);

    // A double click is the shortest way back to nothing, the gesture people already try on a
    // slider they have pushed too far. Both events fire its onChange: input
    // while dragging, so the picture moves with the thumb, and a keyboard
    // arrow lands too.
    const bip = bipolar(body, {
      min: plan.SLIDER_MIN,
      max: plan.SLIDER_MAX,
      title: SLIDER_WORDS[name],
      onChange: (v) => {
        stale();
        state.stopped = null;
        state.grade = { ...state.grade, [name]: v };
        state.touched = true;
        $('auto-note').textContent = t('Set by hand. Fit to this footage puts the sliders back on what was measured.');
        showProblems();
      },
    });
    const input = body.querySelector('input');
    // The keyboard way back to nothing for one slider (the double click's twin):
    // 0 or Delete, since a range input's own keys only go to either end.
    input.addEventListener('keydown', (e) => {
      if (e.key !== '0' && e.key !== 'Delete' && e.key !== 'Backspace') return;
      e.preventDefault();
      input.value = '0';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    input.title = SLIDER_WORDS[name];
    input.id = `s-${name}`;
    body.querySelector('.pill').id = `r-${name}`;
    sliders[name] = bip;
  }
}

const sliders = {};

function readSlider(name) {
  sliders[name].set(Number(state.grade[name] || 0));
}

function syncSliders() {
  for (const name of plan.SLIDERS) readSlider(name);
}

function fillSelect(el, entries, selected) {
  el.replaceChildren();
  for (const [value, label] of entries) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    el.append(option);
  }
  el.value = selected;
}

function buildLookAndFormat() {
  fillSelect($('look'), Object.entries(plan.LOOKS).map(([k, v]) => [k, LOOK_NAMES[k] || v.label]), state.look);
  fillSelect($('format'), Object.entries(plan.OUTPUT_FORMATS).map(([k, v]) => [k, v.label]), state.format);
  showLookNote();
}

/*
 * What a held look (film grain) will cost in room, said for the video on
 * screen before anything is written: the most it can come to, or, with full
 * quality ticked, that it is not held.
 */
function showSizeNote() {
  const el = $('size-note');
  const held = plan.LOOKS[state.look] && plan.LOOKS[state.look].capBitrate;
  const lossless = lossless_();
  if (!held || lossless) { el.hidden = true; return; }
  const m = state.measurements;
  if (settings.get('fullGrain')) {
    el.textContent = t('Film grain at full quality is not held to any size, so the file can come out about sixteen times as big as the original.');
  } else {
    const limit = plan.sizeLimit(state.look, m || {}, {});
    if (m && limit && limit.maxBytes) {
      el.textContent = t('Film grain is noise, which takes a lot of room, so the file is held to at most about {size}. The full quality tick below lifts that.', { size: t('{n} MB', { n: Kit.num(Math.max(1, Math.round(limit.maxBytes / 1e6))) }) });
    } else {
      el.textContent = t('Film grain is noise, which takes a lot of room, so the file is held to a few times the size of the original. The full quality tick below lifts that.');
    }
  }
  el.hidden = false;
}

// Lossless is only honoured while the window offers it.
const lossless_ = () => Boolean(switches.windowLossless && settings.get('lossless'));

function showLookNote() {
  showSizeNote();
  const look = plan.lookCoefficients(state.look);
  $('look-note').textContent = look
    ? t('A look goes on over the finished grade. The preview draws its own noise and its own soft edges, so the amount will match the export and the exact grain will not.')
    : t('A grade puts the picture right. A look is a decision on top of that, and there are two rather than a library of them.');
}

/*
 * The LUT list: none, whatever shipped, and whatever has been chosen since the
 * app opened. A picked file stays on the list so that flicking between it and
 * none, or between two of them, does not mean going back through the dialog.
 */
function buildLutList() {
  const entries = [['', t('None, as recorded')]];
  for (const lut of state.luts) {
    entries.push([lut.path, lut.builtIn ? t('{name} (built in)', { name: lut.name }) : lut.name]);
  }
  fillSelect($('lut'), entries, state.lut || '');
  titleLut();
}

// The list is narrower than some names, so the whole name is on the select too.
function titleLut() {
  const el = $('lut');
  el.title = el.selectedOptions[0] ? el.selectedOptions[0].textContent : '';
}

/* --- loading a video ---------------------------------------------------- */

/*
 * What the chosen paths hold, then the first video that can be read.
 *
 * The walk is main's (the kit's intake), so a folder means the same here as on
 * the command line. A video that cannot be read is passed over for the next
 * one, and it still shows in the run's list with its reason; when none can be,
 * the start screen says so, where choosing something else is the next step.
 */
async function intake(paths) {
  if (state.busy) return;
  paths = (paths || []).filter(Boolean);
  if (!paths.length) return start.error(t('Could not tell where that file is. Try "Choose videos" instead.'));
  const last = (p) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop();
  let g;
  try {
    g = await api.gather(paths);
  } catch (err) {
    return start.error(t('That could not be opened. Try choosing it with the button instead.'));
  }
  if (!g.files.length) {
    start.error(g.missing.length
      ? t('Could not find {name}. It may have been moved or deleted.', { name: last(g.missing[0]) })
      : g.folders === 1 && paths.length === 1 ? t('There are no videos in {name}.', { name: last(paths[0]) })
        : g.folders ? t('There are no videos in those folders.') : t('That could not be opened. Try choosing it with the button instead.'));
    return;
  }
  start.error('');
  lastPaths = paths;
  state.videos = g.files;
  state.folderName = g.folders === 1 && paths.length === 1 ? last(paths[0]) : null;
  let first = null;
  for (let i = 0; i < state.videos.length; i++) {
    state.index = i;
    const problem = await showVideo(state.videos[i].path, { fitNow: true });
    if (!problem) { first = null; break; }
    first = first || problem;
  }
  if (first) {
    // A file ffprobe cannot read is not something to grade, so the editor
    // goes away rather than offering sliders for it.
    startAgain();
    start.error(state.videos.length > 1
      ? t('None of those videos could be read. Choose others.')
      : t('{reason} Choose another video.', { reason: first.replace(/\.?$/, '.') }));
    state.videos = [];
    return;
  }
  showBatch();
}

/*
 * Put one video on screen: the picture, its facts, its measurements. Returns
 * why it could not be read, or null. fitNow fits the sliders to it, which only
 * the first video of a run does: moving on to the next one keeps the grade, so
 * what was set is what every video gets.
 */
async function showVideo(file, { fitNow = false, focusName = true } = {}) {
  fail('');
  state.video = file;
  state.outPath = null;
  // What was measured about the last video says nothing about this one.
  state.measurements = null;
  state.stopped = null;
  $('editor').style.removeProperty('--frame-ar');
  run.reset();
  setMeasuring(true);
  // Written fresh here because measure() only writes the time when it works,
  // and the last video's length stayed up under a file that had none.
  $('time').textContent = '0:00 / 0:00';
  $('scrub').value = '0';

  video.src = api.fileUrl(file);
  video.load();
  $('video-name').textContent = file.split(/[\\/]/).pop();
  $('video-facts').textContent = t('Opening this video. A long one can take a little while.');
  $('start').hidden = true;
  $('editor').hidden = false;
  // Focus lands somewhere the person can see it, not on a hidden start screen.
  if (focusName) $('video-name').focus({ preventScroll: true });

  let result;
  try {
    result = await measureOrDropLut(null);
  } finally {
    setMeasuring(false);
  }
  // Another video was opened while this one was being measured: its own call
  // carries on from here.
  if (result.superseded || state.video !== file) return null;
  const problem = result.problem;
  if (problem) {
    $('auto-note').textContent = t('This video could not be measured, so nothing was fitted. The sliders are as they were.');
    return problem;
  }
  // Fitted the moment it opens, because "point it at a video and it looks
  // better" is the thing that makes this useful to somebody who does not know
  // what a lift or a gamma is. Every slider is still where it can be seen and
  // argued with, which is the half the original never offered.
  if (fitNow) await fit();
  return null;
}

// Opening and measuring a video is the slow part: say so, and keep the buttons
// that would act on a half-opened video from being pressed.
function setMeasuring(on) {
  state.measuring = on;
  $('editor').setAttribute('aria-busy', String(on));
  syncButtons();
}

function syncButtons() {
  $('go').disabled = state.busy || state.measuring || state.starting;
  if (state.videos.length) showBatch();
}

// More than one video in, or a folder: the places to move between them, the
// main button's words, and where the results go.
const isBatch = () => state.videos.length > 1 || state.videos.some((v) => v.from);

function showBatch() {
  const n = state.videos.length;
  $('video-nav').hidden = n < 2;
  $('batch-note').hidden = n < 2;
  $('batch-note').textContent = tn(n, 'The sliders, the LUT, the look and the format go on the video. Fit to this footage measures the one you are looking at.', 'The sliders, the LUT, the look and the format go on all {n} videos. Fit to this footage measures the one you are looking at.');
  $('go').textContent = tn(n, 'Grade it', 'Grade {n} videos');
  $('video-count').textContent = t('{index} of {count}', { index: Kit.num(state.index + 1), count: Kit.num(n) });
  $('prev').disabled = state.busy || state.measuring || state.index === 0;
  $('next').disabled = state.busy || state.measuring || state.index === n - 1;
  showTiles();
  whereField();
}

/*
 * The picture tiles: one for the video being graded, one each when there are
 * several, the current one selected. A tile's picture and length come from
 * main (a frame grabbed with ffmpeg, kept), so a tile is the icon until they
 * are in and the window never waits for them. Drawn again only when the list
 * or the selection changed, so a button press does not flicker the pictures.
 */
const tileInfo = new Map();   // path -> { url, duration }, once main has answered
let tileSignature = '';
let tileList = null;
const tileQueue = [];         // paths waiting for their picture, two at a time
let tilesRunning = 0;

function tileEl(path) {
  const i = state.videos.findIndex((v) => v.path === path);
  return i < 0 ? null : $('video-tiles').querySelector(`.k-tile[data-id="${i}"]`);
}

// A picture that arrived: put it on its own tile, no rebuild of the row.
function patchTile(path) {
  const li = tileEl(path);
  const info = tileInfo.get(path);
  if (!li || !info) return;
  const pic = li.querySelector('.k-tile-pic');
  if (info.url && !pic.querySelector('img')) {
    const img = document.createElement('img');
    img.alt = ''; img.draggable = false; img.src = info.url;
    pic.querySelector('.k-icon')?.remove();
    pic.prepend(img);
  }
  if (info.duration && !pic.querySelector('.k-tile-badge')) {
    const b = document.createElement('span');
    b.className = 'k-tile-badge'; b.textContent = clock(info.duration);
    pic.append(b);
  }
}

function pumpTiles() {
  while (tilesRunning < 2 && tileQueue.length) {
    const path = tileQueue.shift();
    tilesRunning++;
    api.thumbnail(path).then((got) => {
      tileInfo.set(path, { url: got && got.url, duration: got && got.duration });
      patchTile(path);
    }).catch(() => {}).finally(() => { tilesRunning--; pumpTiles(); });
  }
}

function showTiles() {
  const list = $('video-tiles');
  const sig = state.videos.map((v) => v.path).join('\n');
  if (sig === tileSignature && tileList) {
    // Only the selection moved: mark it on the tiles that are there, so a
    // tile with the keyboard focus keeps it, and keep it in view.
    tileList.select(String(state.index), { silent: true });
    list.querySelector('.k-tile[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    return;
  }
  tileSignature = sig;
  $('video-card').classList.toggle('many', state.videos.length > 1);
  const items = state.videos.map((v, i) => {
    const info = tileInfo.get(v.path);
    return {
      id: String(i),
      caption: v.path.split(/[\\/]/).pop(),
      badge: info && info.duration ? clock(info.duration) : '',
      src: info && info.url ? info.url : undefined,
      icon: 'film',
    };
  });
  tileList = Kit.tiles.render(list, items, {
    selected: String(state.index),
    onSelect: (id) => {
      const i = Number(id);
      if (i === state.index) return;
      if (state.busy || state.measuring) { tileList.select(String(state.index), { silent: true }); return; }
      moveTo(i, { fromTiles: true });
    },
  });
  list.querySelector('.k-tile[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  for (const v of state.videos) {
    if (tileInfo.has(v.path)) continue;
    tileInfo.set(v.path, { url: null, duration: null });
    tileQueue.push(v.path);
  }
  pumpTiles();
}

async function moveTo(i, { fromTiles = false } = {}) {
  if (state.busy || state.measuring || i < 0 || i >= state.videos.length) return;
  state.index = i;
  showBatch();
  // From the tiles, focus stays on the tile the keys are moving along.
  const problem = await showVideo(state.videos[i].path, { focusName: !fromTiles });
  if (problem) fail(problem);
}
$('prev').addEventListener('click', () => moveTo(state.index - 1));
$('next').addEventListener('click', () => moveTo(state.index + 1));

// Save next to the originals instead: shown only with a folder in, with a line
// saying where the results go otherwise.
function whereField() {
  const fromFolder = state.videos.find((v) => v.from);
  $('where-field').hidden = !fromFolder;
  if (!fromFolder) return;
  const name = fromFolder.from.replace(/[\\/]+$/, '').split(/[\\/]/).pop();
  $('beside').checked = settings.get('beside');
  $('where-hint').textContent = $('beside').checked
    ? t('Each one is saved beside its original, as name-graded.')
    : t('Otherwise they go in a new folder beside it, {name} (graded), and the folder itself is left as it is.', { name });
}
$('beside').addEventListener('change', () => {
  settings.set('beside', $('beside').checked);
  whereField();
});

/*
 * Measure the footage, through the LUT when there is one.
 *
 * Cheap enough to do again on every LUT change, and it has to be: the
 * measurement is what the automatic grade is derived from, and the LUT runs
 * before the grade, so a measurement taken from the unconverted picture would
 * fit the correction to a picture that will not exist by the time it runs.
 */
let measureRun = 0;
const SUPERSEDED = { superseded: true };
// How the window asks main for a measurement; a seam so the checks can answer it.
let probeFn = (file, lut) => api.probe(file, lut);

/*
 * Each call is numbered, and only the newest one's answer is used: a slower
 * measurement for a LUT that has since been replaced must not write its numbers
 * over the newer ones, or be judged against the newer LUT. A superseded call
 * comes back as SUPERSEDED and changes nothing.
 */
async function measure(lut = state.lut) {
  const mine = ++measureRun;
  $('video-facts').textContent = t('measuring');
  let got;
  try {
    got = await probeFn(state.video, lut);
  } catch (err) {
    if (mine !== measureRun) return SUPERSEDED;
    state.measurements = null;
    $('editor').style.removeProperty('--frame-ar');
    $('video-facts').textContent = t('could not be measured');
    return plainError(err);
  }
  if (mine !== measureRun) return SUPERSEDED;
  state.measurements = got;
  const m = state.measurements;
  const facts = { width: Kit.num(m.width), height: Kit.num(m.height), time: clock(m.duration), fps: Kit.num(m.fps, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) };
  $('video-facts').textContent = m.hasAudio
    ? t('{width} by {height}, {time}, {fps} fps, with sound', facts)
    : t('{width} by {height}, {time}, {fps} fps, no sound', facts);
  $('time').textContent = `0:00 / ${clock(m.duration)}`;
  // The frame takes the shape of the picture, as the kit's studio asks.
  if (m.width && m.height) $('editor').style.setProperty('--frame-ar', String(m.width / m.height));
  if (video.error) showUnplayable();
  showSizeNote();
  showProblems();
  return null;
}

/*
 * Measure, and when it is the LUT that failed, take the LUT off and say so.
 *
 * Main refuses a .cube ffmpeg cannot use, but the refusal looks like any other
 * failed measurement from here, so the way to tell is to measure again with
 * the LUT that was on before. If that works, the LUT was the problem: it goes
 * back to the earlier one, a picked file comes off the list so it cannot be
 * chosen again by accident, and the reason stays up. Otherwise the video
 * itself is the problem, and that is what comes back.
 */
async function measureOrDropLut(previous) {
  // The LUT this run is about, taken now: by the time the answer is back the
  // window may have moved on to another one.
  const bad = state.lut;
  const problem = await measure(bad);
  if (problem === SUPERSEDED) return { superseded: true };
  if (!problem || !bad) return { problem };
  const fallback = previous === bad ? null : previous;
  const still = await measure(fallback);
  if (still === SUPERSEDED) return { superseded: true };
  if (still) {
    // Not the LUT's fault, so it stays chosen for the next video.
    return { problem: still };
  }
  // Only the LUT this run was about comes off, and only if it is still the one
  // chosen: a newer choice is left alone.
  if (state.lut !== bad) return { superseded: true };
  state.lut = fallback;
  state.luts = state.luts.filter((l) => l.builtIn || l.path !== bad);
  buildLutList();
  await loadLutTexture();
  // Said beside the LUT control, and said that it is off for every video, not
  // only this one: it used to vanish from the whole batch with one line that
  // the next press cleared.
  const name = bad.split(/[\\/]/).pop();
  failLut(state.videos.length > 1
    ? t('{name} could not be used, so it was taken off for all the videos. Check it is a 3D .cube file.', { name })
    : t('{name} could not be used, so it was taken off. Check it is a 3D .cube file.', { name }));
  return { problem: null, dropped: true };
}

/*
 * Fit the sliders to the footage, or say why not. When there is nothing to fit
 * to (nothing measured, a flat or noisy picture, moments that disagree) the
 * sliders are not touched at all, hand-set ones included, and the note says so:
 * wiping them to zero and calling that a fit would be a lie both ways.
 */
async function fit() {
  const stats = state.measurements && state.measurements.stats;
  const unfittable = !stats || stats.ylow == null || plan.measuredFlat(stats);
  if (unfittable) {
    $('auto-note').textContent = plan.fitNote(stats);
    return;
  }
  state.grade = plan.autoGrade(stats, { strength: settings.get('cast'), cast: state.measurements.cast });
  state.touched = false;
  syncSliders();
  showProblems();
  $('auto-note').textContent = plan.fitNote(stats);
}

/* --- transport ---------------------------------------------------------- */

function syncScrub() {
  const d = video.duration || (state.measurements && state.measurements.duration) || 0;
  if (!d) return;
  $('scrub').value = String(Math.round((video.currentTime / d) * 2000));
  $('time').textContent = `${clock(video.currentTime)} / ${clock(d)}`;
}

$('play').addEventListener('click', () => {
  if (video.paused) video.play().catch(() => {});
  else video.pause();
});
function playLabel(playing) {
  const icon = Kit.icon(playing ? 'pause' : 'play');
  $('play').querySelector('.k-icon').replaceWith(icon);
  $('play').querySelector('span').textContent = playing ? t('Pause') : t('Play');
}
video.addEventListener('play', () => playLabel(true));
video.addEventListener('pause', () => playLabel(false));
video.addEventListener('ended', () => playLabel(false));
video.addEventListener('timeupdate', syncScrub);
/*
 * The picture cannot be shown. The canvas comes off as well, because the
 * texture on it is still the last video's frame and read as this file's.
 * "ffmpeg will still grade it" is only said once ffmpeg has read the file;
 * a file it cannot read never stays in the editor at all.
 */
function showUnplayable() {
  if (gl && gl.ok) canvas.hidden = true;
  $('frame-note').textContent = state.measurements
    ? t('This machine cannot play this file, so there is nothing to preview. ffmpeg will still grade it, and the export is unaffected.')
    : t('This machine cannot play this file, so there is nothing to preview.');
  $('frame-note').hidden = false;
}
video.addEventListener('error', () => { if (state.video) showUnplayable(); });
// Only clears a note about this file. A note about the machine having no
// WebGL2 is about the machine and has to survive loading another video.
video.addEventListener('loadeddata', () => {
  if (gl && gl.ok) {
    canvas.hidden = false;
    $('frame-note').hidden = true;
  }
});

$('scrub').addEventListener('input', (e) => {
  const d = video.duration || 0;
  if (d) video.currentTime = (Number(e.target.value) / 2000) * d;
});

/*
 * Held rather than toggled, so the picture cannot be left showing the original
 * and then mistaken for the grade.
 *
 * The LUT comes off the card as well as the grade coming out of the uniforms,
 * because the shader's uHasLut is a property of what is loaded rather than of
 * the job, and on log footage the LUT is much the larger of the two changes.
 * Two texture uploads per press, from text already in memory.
 */
const compare = $('compare');
function setComparing(on) {
  if (state.comparing === on) return;
  state.comparing = on;
  compare.classList.toggle('held', on);
  if (gl && gl.ok && state.lutText) gl.setLut(on ? null : state.lutText);
}
compare.addEventListener('pointerdown', () => setComparing(true));
for (const type of ['pointerup', 'pointerleave', 'pointercancel', 'blur']) {
  compare.addEventListener(type, () => setComparing(false));
}
// By keyboard too: held while Space or Enter is held, the same as the pointer.
// The click a key press would also make is not what holds it, so it is ignored.
compare.addEventListener('keydown', (e) => {
  if (e.key !== ' ' && e.key !== 'Enter') return;
  e.preventDefault();
  setComparing(true);
});
compare.addEventListener('keyup', (e) => {
  if (e.key !== ' ' && e.key !== 'Enter') return;
  e.preventDefault();
  setComparing(false);
});
compare.addEventListener('click', (e) => e.preventDefault());

/* --- the controls ------------------------------------------------------- */

let lutRun = 0;
async function useLut(lut) {
  const mine = ++lutRun;
  const previous = state.lut;
  state.lut = lut;
  buildLutList();
  note('');
  fail('');
  failLut('');
  stale();
  state.stopped = null;
  await loadLutTexture();
  // Arrowing down the list changes it several times a second, and each change
  // is a measurement: only the last one's answer is used.
  if (mine !== lutRun) return;
  setMeasuring(true);
  if (lut) $('lut-status').textContent = t('Checking this LUT against the footage...');
  let result;
  try {
    result = await measureOrDropLut(previous);
  } finally {
    if (mine === lutRun) { setMeasuring(false); $('lut-status').textContent = ''; }
  }
  if (mine !== lutRun || result.superseded) return;
  const problem = result.problem;
  // Re-measured always, since the measurement came from the picture the LUT has
  // just changed. Re-fitted only when nobody has moved a slider: values set by
  // hand are kept, and the note says so.
  if (problem) failLut(problem);
  else if (result.dropped) {
    // The LUT was refused and taken off, and failLut has said so: not a new LUT
    // the settings were kept for.
    $('auto-note').textContent = state.touched
      ? t('That LUT was refused and taken off. Your slider settings are as you had them.')
      : $('auto-note').textContent;
    if (!state.touched) await fit();
  } else if (state.touched) {
    $('auto-note').textContent = t('Your slider settings were kept for the new LUT. Fit to this footage refits them to it.');
  } else await fit();
}

$('lut').addEventListener('change', (e) => { titleLut(); useLut(e.target.value || null); });

$('pick-lut').addEventListener('click', async () => {
  const picked = await api.pickLut();
  if (!picked) return;
  if (!state.luts.some((l) => l.path === picked)) {
    state.luts = [...state.luts, { name: picked.split(/[\\/]/).pop().replace(/\.[^.]*$/, ''), path: picked, builtIn: false }];
  }
  await useLut(picked);
});

$('auto').addEventListener('click', () => { stale(); state.stopped = null; fit(); });

$('reset').addEventListener('click', () => {
  stale();
  state.stopped = null;
  state.touched = false;
  state.grade = { ...plan.DEFAULT_GRADE };
  syncSliders();
  showProblems();
  $('auto-note').textContent = t('Back to the footage as shot. Fit to this footage puts it back on the measurements.');
});

$('look').addEventListener('change', (e) => {
  state.look = e.target.value;
  stale();
  state.stopped = null;
  showLookNote();
  showProblems();
});

/*
 * The settings in three tabs (from the walk: a panel that scrolls hides
 * whatever is under the fold, and a tab at least shows there is more). Kit.tabs
 * is the Tool Belt's row; one panel shows at a time, and Grade it stays in view
 * under them whichever is open.
 */
const SIDE_TABS = [['colour', t('Color')], ['look', t('Film look')], ['save', t('Save')]];
let sideTab = 'colour';
const sideTabs = Kit.tabs($('side-tabs'), SIDE_TABS, {
  value: sideTab,
  onChange: (v) => { sideTab = v; },
  panels: { colour: $('panel-colour'), look: $('panel-look'), save: $('panel-save') },
});
function showTab(name) {
  sideTab = SIDE_TABS.some(([v]) => v === name) ? name : 'colour';
  sideTabs.set(sideTab);
}

/*
 * The three settings under and beside the look: kept (Kit.store), so they are
 * the person's choice from one launch to the next. The select and the ticks
 * are put to what is kept when the page loads.
 */
function buildChoices() {
  fillSelect($('cast'), [['gently', t('Gently')], ['fully', t('Fully')]], plan.CAST_STRENGTHS.includes(settings.get('cast')) ? settings.get('cast') : switches.castStrength);
  showCastNote();
  $('full-grain').checked = Boolean(settings.get('fullGrain'));
  $('lossless-field').hidden = !switches.windowLossless;
  $('lossless').checked = lossless_();
  showSizeNote();
}
function showCastNote() {
  $('cast-note').textContent = $('cast').value === 'fully'
    ? t('Fit to this footage estimates the light with three published methods and corrects all of a colour cast, less when they disagree.')
    : t('Fit to this footage estimates the light with three published methods and corrects about half of a colour cast, so a warm or cool picture keeps its feel.');
}
$('cast').addEventListener('change', () => {
  settings.set('cast', $('cast').value);
  showCastNote();
});
$('full-grain').addEventListener('change', () => {
  settings.set('fullGrain', $('full-grain').checked);
  stale();
  showSizeNote();
});
$('lossless').addEventListener('change', () => {
  settings.set('lossless', $('lossless').checked);
  stale();
  showSizeNote();
});

$('format').addEventListener('change', (e) => {
  state.format = e.target.value;
  stale();
  state.stopped = null;
  showProblems();
});

/* --- exporting ---------------------------------------------------------- */

// Where the run is, for the progress that main reports for the video it is on.
let at = { index: 0, count: 1 };

function working(on, stage, progress) {
  state.busy = on;
  syncButtons();
  if (!on) return;
  const p = Math.max(0, Math.min(1, progress || 0));
  // Until the first real figure arrives the bar sweeps, so it never sits at 0%
  // looking stuck while the footage is measured and the encoder starts.
  const waiting = p === 0;
  const what = waiting ? t('Getting ready') : (stage || t('Working'));
  if (at.count > 1) {
    run.working({ what: waiting && at.index > 0 ? stage || t('Working') : what, count: t('{index} of {count}', { index: Kit.num(at.index + 1), count: Kit.num(at.count) }), fraction: (at.index + p) / at.count, unknown: waiting && at.index === 0, file: state.videos[at.index].name });
  } else {
    run.working({ what, fraction: p, unknown: waiting, count: waiting ? '' : Kit.num(Math.round(p * 100) / 100, { style: 'percent' }) });
  }
}

api.onProgress(({ stage, progress }) => {
  if (state.busy) working(true, stage, progress);
});

// One press at a time: set at once, before anything is awaited, so a double
// click or a held Enter cannot open a second Save window or start a second run.
$('go').addEventListener('click', async () => {
  if (state.busy || state.starting || state.measuring) return;
  state.starting = true;
  syncButtons();
  try {
    await startGrade();
  } finally {
    state.starting = false;
    syncButtons();
  }
});

async function startGrade() {
  fail('');
  run.reset();

  const problems = plan.validate(job(), state.measurements || {}).filter((p) => p.level === 'error');
  if (problems.length) return fail(problems.map((p) => p.message).join('\n'));

  if (isBatch()) return gradeMany();

  // One video named on its own. The name is worked out by plan.js so that the
  // app and the command line land on the same one, and it is offered rather
  // than imposed: the dialog is where somebody says where they want it.
  const suggested = plan.outputPathFor(job(), () => false).split(/[\\/]/).pop();
  let out;
  try {
    out = await api.chooseOutput(suggested, job());
  } catch (err) {
    return fail(plainError(err));
  }
  if (!out) return;

  at = { index: 0, count: 1 };
  working(true, t('Grading'), 0);
  const r = await api.grade(job(), out, { lossless: lossless_(), fullGrain: settings.get('fullGrain') });
  working(false);

  if (r.ok) {
    state.outPath = r.path;
    belt.made(r.path);   // in a flow, a result in the flow's folder wakes Done up
    // The name, not the whole path; the path is on the line for the asking, and
    // Show me the file opens the folder.
    // A name that says another kind than the Format was written as the name
    // says, and the line says so rather than leaving the two to disagree.
    lastDone = { kind: 'one', path: r.path, format: r.format && r.format !== state.format ? r.format : null, lengthNote: Boolean(r.note), soundNote: Boolean(r.soundReencoded) };
    run.done(doneCard(lastDone));
    const line = document.querySelector('#run .k-run-done-where');
    if (line) line.title = r.path;
  } else if (r.cancelled) {
    // Said, so a stop is not mistaken for a crash or for nothing happening.
    run.done({ title: t('Stopped. Nothing was saved.'), where: t('Your video was not changed.'), reveal: false });
  } else {
    run.reset();
    fail(plainError(r.error));
  }
}

// The first line of why a video could not be graded, short enough for a row.
// The kit's row can wrap it (styles.css), and the whole reason is on the row too.
function shortReason(message) {
  const text = plainError(message).split('\n')[0].replace(/\s+/g, ' ');
  return text.length > 160 ? `${text.slice(0, 157)}...` : text;
}

// How long a run took, said whole.
function tookIn(seconds) {
  const s = Math.max(1, Math.round(seconds));
  return s < 60
    ? tn(s, 'In {n} second', 'In {n} seconds')
    : t('In {minutes} min {seconds} s', { minutes: Kit.num(Math.floor(s / 60)), seconds: Kit.num(s % 60) });
}

/*
 * The finished card, worked out from facts (what was written, how many, where)
 * rather than kept as text, so a language switch can say the same card in the
 * new language. d is what lastDone holds: kind 'one' for a video on its own,
 * 'many' for several or a folder.
 */
function doneCard(d) {
  const nameOf = (p) => String(p).split(/[\\/]/).pop();
  if (d.kind === 'one') {
    const named = d.format
      ? t('Saved as {name} ({format}, as the name says)', { name: nameOf(d.path), format: (plan.OUTPUT_FORMATS[d.format] || {}).label || d.format })
      : t('Saved as {name}', { name: nameOf(d.path) });
    const notes = [
      d.lengthNote ? t('The original does not say how long it is, so the finished video could not be checked for being complete. Play it through once.') : '',
      d.soundNote ? t('Where the new file could not hold the original sound, it was re-encoded as AAC.') : '',
    ].filter(Boolean).join(' ');
    return { title: t('Done. Graded.'), where: notes ? `${named}. ${notes}` : named };
  }
  const folders = d.folders || [];
  const written = d.graded;
  const oneFolder = folders.length === 1 && !d.besideCount;
  let where = '';
  if (folders.length === 1 && !d.besideCount) where = tn(written, 'Saved {n} file in {folder}', 'Saved {n} files in {folder}', { folder: folders[0] });
  else if (folders.length > 1 && !d.besideCount) where = tn(written, 'Saved {n} file in {folders} new folders beside the originals', 'Saved {n} files in {folders} new folders beside the originals', { folders: Kit.num(folders.length) });
  else if (folders.length) {
    const inFolders = written - d.besideCount;
    where = folders.length === 1
      ? tn(inFolders, 'Saved {n} file in {folder}', 'Saved {n} files in {folder}', { folder: folders[0] })
      : tn(inFolders, 'Saved {n} file in {folders} new folders', 'Saved {n} files in {folders} new folders', { folders: Kit.num(folders.length) });
    where += `. ${tn(d.besideCount, '{n} was saved next to its original', '{n} were saved next to their originals')}`;
  } else if (written) where = t('Saved next to each original');
  if (d.soundNote) where += `${where ? '. ' : ''}${t('Where the new file could not hold the original sound, it was re-encoded as AAC.')}`;
  if (d.stopped) where += `${where ? '. ' : ''}${t('The rest were left as they were. Press Grade again to carry on with them.')}`;
  let title;
  if (d.stopped && !d.tried) title = tn(d.n, 'Stopped. The video was not changed.', 'Stopped. None of the {n} videos were changed.');
  else if (d.stopped) {
    title = d.failed
      ? t('Stopped after {tried} of {count}. {graded} graded, {failed} could not be graded.', { tried: Kit.num(d.tried), count: Kit.num(d.n), graded: Kit.num(written), failed: Kit.num(d.failed) })
      : t('Stopped after {tried} of {count}. {graded} graded.', { tried: Kit.num(d.tried), count: Kit.num(d.n), graded: Kit.num(written) });
  } else {
    title = d.failed
      ? t('Done. {graded} graded, {failed} could not be read or graded.', { graded: Kit.num(written), failed: Kit.num(d.failed) })
      : t('Done. {graded} graded.', { graded: Kit.num(written) });
  }
  return {
    title,
    detail: written && d.seconds != null ? tookIn(d.seconds) : '',
    where,
    reveal: Boolean(d.path),
    revealLabel: oneFolder ? t('Show me the folder') : t('Show me the file'),
  };
}

/*
 * Several videos, or a folder: each graded on its own with the same settings,
 * one after another, and no Save window. A video named on its own is saved
 * beside itself; a folder's go into a new folder beside it, "Holiday (graded)",
 * unless Save next to the originals is ticked. One that fails does not stop the
 * rest, and the list says why for each.
 */
async function gradeMany() {
  // A run that was stopped and not changed since carries on where it left off,
  // in the same results folder: the ones already graded stay as they are rather
  // than being done again into a second folder.
  const before = state.stopped && state.stopped.paths.join('\n') === state.videos.map((v) => v.path).join('\n') ? state.stopped : null;
  state.stopped = null;
  const items = state.videos.map((v) => {
    const kept = before && before.done.get(v.path);
    return { name: v.name, path: v.path, state: kept ? 'done' : 'waiting', note: kept ? kept.note : '', out: kept ? kept.out : null, folder: kept ? kept.folder : null, soundReencoded: Boolean(kept && kept.soundReencoded) };
  });
  const rows = () => items.map((it) => ({ name: it.name, state: it.state, note: it.note }));
  const beside = settings.get('beside');
  const thisRun = before ? before.run : ++runNo;
  stopping = false;
  at = { index: 0, count: items.length };
  const started = Date.now();
  working(true, t('Grading'), 0);
  run.queue(rows());

  let stoppedAt = null;
  for (let i = 0; i < items.length; i++) {
    if (stopping) { stoppedAt = i; break; }
    const it = items[i];
    if (it.state === 'done') continue;
    at.index = i;
    it.state = 'working';
    working(true, t('Grading'), 0);
    run.queue(rows());
    const r = await api.grade({ ...job(), video: it.path }, null, { beside, run: thisRun, lossless: lossless_(), fullGrain: settings.get('fullGrain') });
    if (r.cancelled) {
      // stopped part way: nothing of it was kept, so it counts as not started
      it.state = 'waiting';
      stoppedAt = i;
      break;
    }
    if (r.ok) {
      it.state = 'done';
      it.out = r.path;
      it.folder = r.folder || null;
      it.soundReencoded = Boolean(r.soundReencoded);
      it.note = [...r.warnings, r.note].filter(Boolean).join(' ');
      belt.made(r.path);   // in a flow, each result in the flow's folder is reported
    } else {
      it.state = 'failed';
      it.note = shortReason(r.error);
    }
  }
  const seconds = (Date.now() - started) / 1000;
  state.busy = false;
  syncButtons();
  for (const it of items) if (it.state === 'waiting' && stoppedAt !== null) it.note = t('Not started');
  run.queue(rows());

  const written = items.filter((it) => it.out);
  const failed = items.filter((it) => it.state === 'failed').length;
  const n = items.length;

  if (stoppedAt === null && failed === n) {
    run.failed(tn(n, 'None of the {n} video could be graded. The list says why for each.', 'None of the {n} videos could be graded. The list says why for each.'));
    return;
  }

  const tried = written.length + failed;
  // A folder's results are in one new folder beside it unless Save next to
  // the originals was ticked (decided 2026-11-20); Show me the folder opens it.
  const folders = [...new Set(written.map((it) => it.folder).filter(Boolean))];
  const besideCount = written.filter((it) => !it.folder).length;
  const nameOf = (p) => p.split(/[\\/]/).pop();
  if (stoppedAt !== null) {
    state.stopped = { run: thisRun, paths: state.videos.map((v) => v.path), done: new Map(written.map((it) => [it.path, { out: it.out, folder: it.folder, note: it.note, soundReencoded: it.soundReencoded }])) };
  }
  const oneFolder = folders.length === 1 && !besideCount;
  state.outPath = oneFolder ? folders[0] : (written[0] && written[0].out) || null;
  const facts = {
    kind: 'many', n, tried, graded: written.length, failed, folders: folders.map(nameOf), besideCount,
    seconds, stopped: stoppedAt !== null, path: state.outPath, soundNote: written.some((it) => it.soundReencoded),
  };
  lastDone = stoppedAt === null ? facts : null;
  run.done(doneCard(facts));
}

// Cancel stops the video being graded at once and starts none after it.
// The run part's button calls this; main removes the part file.
function stop() {
  stopping = true;
  api.cancelGrade();
}

// Escape cancels a grade, the same as the Cancel button.
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.busy && !e.defaultPrevented) { e.preventDefault(); stop(); }
});

function startAgain() {
  // state.video goes first so the error the emptied <video> raises is not
  // taken for a file that cannot be played.
  state.video = null;
  video.pause();
  video.removeAttribute('src');
  video.load();
  state.measurements = null;
  state.outPath = null;
  state.videos = [];
  state.index = 0;
  tileSignature = '';
  tileList = null;
  $('video-tiles').replaceChildren();
  state.stopped = null;
  state.touched = false;
  state.measuring = false;
  state.grade = { ...plan.DEFAULT_GRADE };
  syncSliders();
  fail('');
  failLut('');
  note('');
  $('drop-note').hidden = true;
  run.reset();
  $('video-name').textContent = '';
  $('video-facts').textContent = '';
  $('go').textContent = t('Grade it');
  $('where-field').hidden = true;
  if (gl && gl.ok) {
    canvas.hidden = false;
    $('frame-note').hidden = true;
  }
  $('time').textContent = '0:00 / 0:00';
  $('scrub').value = '0';
  $('editor').hidden = true;
  $('start').hidden = false;
}

$('clear').addEventListener('click', () => {
  startAgain();
  start.error('');
});

/* --- choosing a file ---------------------------------------------------- */

async function browse() {
  const picked = await api.pickVideo();
  if (picked.length) intake(picked);
}

// Windows and Linux pickers take files or folders, never both in one.
async function chooseFolder() {
  const picked = await api.pickFolder();
  if (picked.length) intake(picked);
}

// A drop anywhere in the window, the drop zone included. The only way a
// dropped file becomes readable is through the bridge: Electron 32 removed
// File.path, so reading it off the File object returns undefined and the drop
// quietly does nothing. admitDropped both resolves the path and registers it.
// The files are spread into a plain array first: a FileList does not survive
// the trip through contextBridge as something iterable.
const veil = Kit.veil({
  say: t('Drop videos or a folder to grade'),
  icon: 'colour',
  // Only on the start screen, as it always was: a drop on a video being graded
  // does nothing, rather than throwing the grade away.
  when: () => !state.video && !state.busy,
  onOver: (on) => start.over(on),
  onDrop: async (files) => {
    let paths = [];
    try {
      paths = await api.admitDropped([...files]);
    } catch (err) {
      paths = [];
    }
    if (paths.length) intake(paths);
    else start.error(t('That could not be opened. Try choosing it with the button instead.'));
  },
});
void veil;

// Without this, a file dropped anywhere but the veil makes the window
// navigate to it and the app is gone. Main refuses the navigation as well, so
// this is the polite half of a belt and braces.
for (const type of ['dragover', 'drop']) {
  document.addEventListener(type, (e) => e.preventDefault());
}

// A drop while a video is open is ignored on purpose (it would throw the
// grade away), and now says so rather than doing nothing.
let dropNoteTimer = null;
document.addEventListener('drop', () => {
  if (!state.video && !state.busy) return;
  const el = $('drop-note');
  el.textContent = state.busy
    ? t('A grade is running, so the dropped file was left alone. Stop it, or wait, before opening another video.')
    : t('A video is already open, so the dropped file was left alone. Choose Start again to open different ones.');
  el.hidden = false;
  clearTimeout(dropNoteTimer);
  dropNoteTimer = setTimeout(() => { el.hidden = true; }, 8000);
});

/* --- go ----------------------------------------------------------------- */

buildSliders();
syncSliders();
buildLookAndFormat();
buildChoices();
startPreview();

api.listLuts().then((luts) => {
  state.luts = luts || [];
  buildLutList();
});

/* --- across a language switch -------------------------------------------- */

/*
 * Picking another language reloads the window, which would drop what is on
 * screen. Told just before, this keeps what was chosen (the videos as they
 * came in, which one is showing), how it was set up (the LUT, the sliders if
 * they were moved, the look and the format) and a finished result, once, for
 * the page that loads next to put back. The videos come back through the same
 * path a drop takes (gather, which refuses anything that was not chosen); the
 * LUT through the same check as any LUT.
 */
function keepForSwitch() {
  if (!state.video || !lastPaths.length) return;
  carried.set('carry', {
    paths: lastPaths,
    index: state.index,
    lut: state.lut,
    touched: state.touched,
    grade: state.touched ? state.grade : null,
    look: state.look,
    format: state.format,
    tab: sideTab,
    done: $('run').dataset.state === 'done' && lastDone ? lastDone : null,   // facts, not words: said again in the new language
  });
}

async function restore() {
  const carry = carried.get('carry');
  carried.set('carry', {});
  if (!carry || !Array.isArray(carry.paths) || !carry.paths.length) return;
  try {
    await intake(carry.paths.map(String));
    if (!state.video) return;
    if (carry.lut && typeof carry.lut === 'string') {
      await api.listLuts().then((luts) => { state.luts = luts || []; });
      if (!state.luts.some((l) => l.path === carry.lut)) {
        state.luts = [...state.luts, { name: carry.lut.split(/[\\/]/).pop().replace(/\.[^.]*$/, ''), path: carry.lut, builtIn: false }];
      }
      await useLut(carry.lut);
    }
    if (plan.LOOKS[carry.look]) { state.look = carry.look; $('look').value = carry.look; showLookNote(); }
    if (plan.OUTPUT_FORMATS[carry.format]) { state.format = carry.format; $('format').value = carry.format; }
    if (typeof carry.tab === 'string') showTab(carry.tab);
    if (carry.touched && carry.grade && typeof carry.grade === 'object') {
      for (const name of plan.SLIDERS) if (Number.isFinite(Number(carry.grade[name]))) state.grade[name] = Number(carry.grade[name]);
      state.touched = true;
      syncSliders();
      showProblems();
    }
    if (Number.isInteger(carry.index) && carry.index > 0 && carry.index < state.videos.length) await moveTo(carry.index);
    const d = carry.done;
    if (d && (d.kind === 'one' || d.kind === 'many') && typeof d.path === 'string') {
      state.outPath = d.path;
      const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
      lastDone = d.kind === 'one'
        ? { kind: 'one', path: d.path, format: typeof d.format === 'string' ? d.format : null, lengthNote: Boolean(d.lengthNote), soundNote: Boolean(d.soundNote) }
        : { kind: 'many', n: num(d.n), tried: num(d.tried), graded: num(d.graded), failed: num(d.failed), folders: (Array.isArray(d.folders) ? d.folders : []).map(String), besideCount: num(d.besideCount), seconds: d.seconds == null ? null : num(d.seconds), stopped: false, path: d.path, soundNote: Boolean(d.soundNote) };
      run.done(doneCard(lastDone));
    }
  } catch (err) { /* nothing to put back; the start screen is there */ }
}
restore();
