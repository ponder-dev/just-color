'use strict';

/*
 * Just Color: make a video look right. Apply a conversion LUT, adjust the
 * grade, add a film look, entirely on your own machine.
 *
 * This file is only wiring. plan.js decides, engine.cjs does the ffmpeg work,
 * preview.js draws the same decisions on the graphics card, and none of the
 * three knows anything about Electron, so all of it runs from a plain node
 * script and the command line is a wrapper rather than a second app.
 *
 * The shell around that is shared across the family: lifecycle, window
 * options, the licences window, reveal, open-site and the media scheme are the
 * same in every tool in this family. The media scheme earns its keep here more
 * than anywhere: the preview is a WebGL shader sampling a <video>, so the page
 * genuinely has to be able to play the file that was picked, and doing that by
 * turning webSecurity off would be handing the page every file on the disk.
 *
 * Two rules hold throughout. The video and the LUT you pick are only ever
 * read, and the app never touches the network: no updater, no telemetry, no
 * version check. The single thing that can leave this machine is a browser
 * being told to open ponderdev.com, from one hardcoded handler that takes no
 * arguments.
 */

const { app, BrowserWindow, screen, ipcMain, dialog, shell, protocol, session } = require('electron');
// The frame: a dark title bar of the app's own on Windows and Linux, the traffic lights on a Mac.
const { frame, dress } = require('./kit/window.cjs');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const { Readable } = require('node:stream');

const plan = require('./plan.js');
const switches = require('./switches.js');
const engine = require('./engine.cjs');
const binaries = require('./binaries.cjs');
const { scan, resultsFolder, resultDir } = require('./kit/scan.cjs');

// The tool's own version, from its package.json. Not app.getVersion(): run by
// a test or a harness, Electron reports its own version instead.
const APP_VERSION = (() => {
  try { return require(path.join(__dirname, '..', 'package.json')).version; } catch (e) { return app.getVersion(); }
})();

// The window's language on this side too, so a picker's title and every
// message sent to the window say the same language as the page. The window
// tells it the language as it starts; until then it is English.
const { language } = require('./kit/lang.cjs');
const { offerMenuEntry } = require('./kit/desktop.cjs');
// Your turn in a flow (CONTRACT.md section 13): the belt opens this window with files handed in.
const { create: createTurn } = require('./kit/turn.cjs');
const { family } = require('./kit/family.cjs');
const words = language({
  ipcMain, shell,
  strings: require('./renderer/strings.js'),
  issues: 'https://github.com/ponder-dev/just-color/issues',
  tool: 'Just Color',
});
// The plan's and the engine's sentences (what they refuse and say) in the
// window's language too; the command line never does this and stays English.
plan.useWords(words);
// "Try Just Fits": a sibling's page on ponderdev.com, by id only.
family({ ipcMain, shell });

let win = null;
let licenceWindow = null;
let running = null;
// The folder of the last file chosen, from a dialog or a drop. Windows starts
// an Open window in Downloads otherwise, which is usually empty and, filtered
// to videos or .cube files, shows nothing at all.
let lastOpenDir = null;

/* --- the bundled parts ------------------------------------------------- */

function resourceDir(name) {
  return app.isPackaged
    ? path.join(process.resourcesPath, name)
    : path.join(__dirname, '..', name);
}

// A packaged app must never fall back to a system ffmpeg: somebody who
// downloaded a finished app should not discover it needs a video encoder
// installing. The command line is the opposite and does fall back, which is
// why the two share a resolver with a flag rather than each having their own.
// Run from source the app may fall back too, as Just Caption does, because a
// checkout on a platform with no vendored build (Linux arm64) has nothing else.
// Packaged, electron-builder copies vendor/ffmpeg to resources/ffmpeg. From
// source it is still in vendor/, so resourceDir('ffmpeg') would point at a
// folder that does not exist and every video failed to measure.
function ffmpegDir() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'ffmpeg')
    : path.join(__dirname, '..', 'vendor', 'ffmpeg');
}

// Looked up once. Run from source the lookup can shell out to where or which,
// which blocks the main process (on Windows that is the whole window going
// "Not Responding") for as long as the system takes, and used to happen on
// every probe and every grade.
const found = new Map();
function binary(name) {
  if (!found.has(name)) found.set(name, binaries.resolve(name, [ffmpegDir()], !app.isPackaged));
  return found.get(name);
}

/*
 * The one LUT that ships, and the only one this app did not have to be given.
 *
 * It is generated by scripts/make-lut.mjs from the published S-Log3 curve and
 * the published S-Gamut3.Cine primaries, so there is no third-party asset in
 * this repository whose provenance anybody has to take on trust. Everything
 * else is a file the person using the app went and chose.
 */
function builtInLuts() {
  return engine.listLuts([{ dir: resourceDir('luts'), builtIn: true }]);
}

/* --- serving the files to the page ------------------------------------- */

/*
 * The page is loaded from disk and has to show what the person using the app
 * picked, so something has to bridge the two. The tempting shortcut is
 * webSecurity: false, which lets any page read any file and is not a shortcut,
 * it is turning the wall off. Instead there is one scheme, and it serves
 * exactly the files that were chosen in the file dialog or dropped on the
 * window.
 *
 * The allowlist is the whole point. A protocol handler that will stream any
 * absolute path is a file read primitive dressed up as a convenience, so this
 * one resolves symlinks at both ends and refuses anything it was not handed.
 */
const MEDIA_SCHEME = 'justcolor-media';
const allowed = new Set();

/*
 * Registered before the app is ready, which is the only time this can happen.
 *
 * standard so relative URLs and origins behave, secure so the page is not
 * downgraded to mixed content, supportFetchAPI and stream so a <video> can ask
 * for byte ranges and seek.
 *
 * corsEnabled is the one that is not in the shell, and it is here because this
 * tool is the only one in the family that reads pixels back out of the video
 * rather than only playing it. The preview is a shader sampling a <video>, the
 * page is loaded from disk, and this is a scheme of its own, so that read is
 * cross-origin. Without CORS turned on for the scheme, a request the video
 * element makes in CORS mode is refused outright and the file simply never
 * loads; with it on, and the header the handler sends, the frame can be
 * uploaded to a texture.
 */
protocol.registerSchemesAsPrivileged([{
  scheme: MEDIA_SCHEME,
  privileges: {
    standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true,
  },
}]);

/*
 * What the page is allowed to be handed, and as what.
 *
 * Video only, because the only thing the window renders is the clip being
 * graded. LUTs are not on this list on purpose: a .cube never goes to the page
 * as a file, it goes as text through read-lut, so it needs no scheme and gets
 * none.
 *
 * An extension that is not here is still served, as application/octet-stream,
 * which a <video> will refuse to play. Anything not on the allowlist is
 * refused outright, which is a different thing and is the security boundary.
 */
const MEDIA_TYPES = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime',
  '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo',
  '.mpg': 'video/mpeg', '.mpeg': 'video/mpeg',
};

// The extensions offered in the picker. Wider than MEDIA_TYPES, because ffmpeg
// will happily grade something Chromium cannot play, and the preview says so
// rather than the file being refused outright.
const VIDEO_EXTENSIONS = ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'mpg', 'mpeg', 'wmv', 'flv'];
const VIDEO_DOTTED = VIDEO_EXTENSIONS.map((e) => `.${e}`);

// What Just Color's own results are called, so a folder done once and then
// again is not graded on top of itself: a file ending -graded, and a folder
// ending (graded).
const RESULTS_WORD = 'graded';
const OURS = /-graded( \d+)?$/i;

/*
 * Everything the person picked or dropped, files and folders: the only paths
 * gather will look inside. A page that could hand gather any path would be able
 * to list, and then ask to play, any file on the disk, which is the wall the
 * media scheme exists to keep. The paths here are what the file dialog returned
 * and what the preload resolved from a real drop.
 */
const chosen = new Set();

function choose(paths) {
  for (const p of paths) {
    try { chosen.add(fs.realpathSync(path.resolve(p))); } catch (err) { /* gone already: nothing to allow */ }
  }
  return paths;
}

/*
 * The LUTs the page may ask about: the ones that shipped (list-luts) and the
 * ones the person picked (pick-lut). A LUT path is read as text and handed to
 * ffmpeg, so it is held to the same rule as a video: only what was chosen.
 */
const lutsAllowed = new Set();

function allowLut(p) {
  try { lutsAllowed.add(fs.realpathSync(path.resolve(String(p)))); } catch (err) { /* gone already */ }
  return p;
}

function requireLut(p) {
  if (!p) return;
  let real;
  try {
    real = fs.realpathSync(path.resolve(String(p)));
  } catch (err) {
    throw new Error(words.t('Cannot read {name}', { name: path.basename(String(p)) }));
  }
  if (!lutsAllowed.has(real)) throw new Error(words.t('That LUT was not one you chose, so it will not be opened'));
}

// What this run wrote, so Show me the file can open it and nothing else the
// page names.
const produced = new Set();

function isChosen(p) {
  try { return chosen.has(fs.realpathSync(path.resolve(String(p)))); } catch (err) { return false; }
}

// The folder each gathered video came in with (null for one named on its own),
// and its path as the walk wrote it.
// Main's own record from gather, never the page's word, so a results folder is
// always worked out from where the video really is.
const gathered = new Map();
// The flow the window was opened for, if any (set in registerHandlers, before the first window).
let beltTurn = null;
// Where the current run puts a folder's results: one results folder per folder
// per run ("Holiday (graded)", then "Holiday (graded) 2" the next time).
let placing = null;

// Remove dir, and the folders above it as far as stop, while they are empty.
function removeEmpty(dir, stop) {
  for (let d = dir; d.startsWith(stop); d = path.dirname(d)) {
    try { fs.rmdirSync(d); } catch (err) { break; }
    if (d === stop) break;
  }
}

/** Add picked files to the set the media scheme will serve. */
function allowMedia(paths) {
  for (const p of paths) {
    try {
      allowed.add(fs.realpathSync(path.resolve(p)));
    } catch (err) {
      // A file that cannot be resolved cannot be served either, so there is
      // nothing to record and nothing to report here.
    }
  }
  return paths;
}

/** Throws unless every path came out of the file dialog or a drop. */
function requireAllowed(paths) {
  for (const p of paths) {
    let real;
    try {
      real = fs.realpathSync(path.resolve(p));
    } catch (err) {
      throw new Error(words.t('Cannot read {name}', { name: path.basename(String(p)) }));
    }
    if (!allowed.has(real)) throw new Error(words.t('That file was not one you chose, so it will not be opened'));
  }
}

function mediaUrl(file) {
  // Kept in the query rather than the path because a standard scheme
  // normalises its path, and a Windows path or one containing ".." must
  // survive the round trip byte for byte.
  return `${MEDIA_SCHEME}://file/?p=${encodeURIComponent(file)}`;
}

/**
 * Answers the media scheme, with byte ranges, so a long file can be scrubbed.
 * Called once the app is ready. Exported so the window test registers the
 * same handler the app uses rather than a stand-in written to pass.
 */
function serveMedia() {
  // Nothing in this app wants a camera, a microphone, a notification or a
  // location, so no request for one can be genuine.
  session.defaultSession.setPermissionRequestHandler((_wc, perm, done) => done(perm === 'clipboard-sanitized-write'));   // only Copy skill's clipboard write; every other permission refused

  protocol.handle(MEDIA_SCHEME, async (request) => {
    const asked = new URL(request.url).searchParams.get('p');
    if (!asked) return new Response('No file asked for', { status: 400 });

    let file;
    try {
      file = fs.realpathSync(path.resolve(asked));
    } catch (err) {
      return new Response('Not found', { status: 404 });
    }
    if (!allowed.has(file)) return new Response('Not yours to read', { status: 403 });

    const stat = await fsp.stat(file);
    const type = MEDIA_TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';

    // Chromium asks for ranges as soon as anyone drags a playhead, and a
    // handler that answers 200 with the whole file every time makes scrubbing
    // a long file feel broken.
    let start = 0;
    let end = stat.size - 1;
    let status = 200;
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(request.headers.get('range') || '').trim());
    if (range && (range[1] || range[2])) {
      if (range[1]) {
        start = Number(range[1]);
        if (range[2]) end = Math.min(end, Number(range[2]));
      } else {
        start = Math.max(0, stat.size - Number(range[2]));
      }
      if (start > end || start >= stat.size) {
        return new Response('Range not satisfiable', {
          status: 416,
          headers: { 'Content-Range': `bytes */${stat.size}` },
        });
      }
      status = 206;
    }

    const headers = {
      'Content-Type': type,
      'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes',
      // Local files only, so there is nowhere for this to be cached to.
      'Cache-Control': 'no-store',
      /*
       * Without this the preview is a black rectangle, and nothing says so.
       *
       * The page is loaded from disk and this is a scheme of its own, so a
       * <video> playing through it is cross-origin to the page that holds it.
       * Chromium will play it quite happily, and then refuse to let WebGL read
       * a frame out of it: "the video element contains cross-origin data, and
       * may not be loaded". The whole preview depends on exactly that read.
       * The failure is a caught exception inside the draw loop, so the picture
       * simply never appears and no test that only boots the window sees
       * anything wrong.
       *
       * The pair to this is crossorigin="anonymous" on the <video> in
       * index.html. Both are needed: the header alone does nothing to a
       * request that was never a CORS request.
       *
       * A wildcard rather than an origin, because it grants nothing. This
       * handler already refuses every path that was not chosen in a file
       * dialog or dropped on the window, and that refusal has nothing to do
       * with who is asking. There is also nobody else to ask: the app never
       * navigates, never opens a second window, and its policy allows no
       * remote content at all.
       */
      'Access-Control-Allow-Origin': '*',
    };
    if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;

    return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), { status, headers });
  });
}

/* --- wiring ------------------------------------------------------------ */

// The window options live out here so the window test can build its window
// from the same object the app does. A test that writes its own options is
// testing its own options.
const WINDOW_OPTIONS = {
  width: 1100,
  height: 800,
  // Not 900: the kit's one-column page starts at max-width 900px, which
  // matches a 900 wide window, and the settings then sit under a page scroll.
  // The margin over 901 is for a frame that takes a few pixels of the width.
  minWidth: 920,
  minHeight: 640,
  // The kit's frame: the title bar, and backgroundColor (the kit's --bg, so
  // nothing flashes while the page loads). The window test compares them.
  ...frame(),
  webPreferences: {
    preload: path.join(__dirname, 'preload.cjs'),
    contextIsolation: true,
    nodeIntegration: false,
    // The version for the start screen, read back by the preload. A sandboxed
    // preload cannot read package.json itself.
    additionalArguments: ['--app-version=' + APP_VERSION],
  },
};

// A laptop at 1366x768 has about 728 pixels of height left for a window once
// the taskbar (or the menu bar and Dock) is taken off, and a window opened
// taller than that put the bottom of the screen, the main button included,
// out of reach under the taskbar. So the window, and its minimum, are fitted
// to the work area of the screen it opens on.
function fitToScreen(opts) {
  const area = screen.getPrimaryDisplay().workAreaSize;
  const fit = { ...opts };
  for (const [key, side] of [['width', 'width'], ['height', 'height'], ['minWidth', 'width'], ['minHeight', 'height']]) {
    if (typeof fit[key] === 'number') fit[key] = Math.min(fit[key], area[side]);
  }
  return fit;
}

/*
 * Exported so test/window.test.cjs can register the same handlers against its
 * own window. Without that the test would be checking a renderer that has
 * nothing to talk to, and would miss a handler going missing here.
 */
function registerHandlers({ argv = process.argv } = {}) {
  // Read before the first window is made. Files handed in go through the same
  // door a dropped file does (they are chosen, then gathered by the page), and
  // once the person says Done or Skip the window closes itself (a test keeps it open).
  beltTurn = createTurn({
    app, ipcMain, tool: 'justcolor', argv,
    admit: (paths) => choose(paths.filter((p) => typeof p === 'string')).filter(isChosen),
    getWindow: () => win,
    afterAnswer: () => { if (process.env.JUST_TEST_NO_WINDOW !== '1') setTimeout(() => app.quit(), 1500); },
  });

  // Nothing in this app navigates and nothing opens a second window of its
  // own, so both are refused rather than filtered. There is no allowlist to
  // get wrong if there is no allowlist.
  app.on('web-contents-created', (_e, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (e) => e.preventDefault());
  });

  // Dropping a file or a folder is the same act of choosing as picking one,
  // so it counts the same. The paths can only have come from webUtils in the
  // preload, and one that does not resolve on disk is dropped here.
  ipcMain.handle('admit-dropped', async (_e, paths) => {
    const list = (Array.isArray(paths) ? paths : [paths]).filter((p) => typeof p === 'string');
    choose(list);
    const admitted = list.filter(isChosen);
    if (admitted.length) lastOpenDir = path.dirname(path.resolve(admitted[0]));
    return admitted;
  });

  // Only a path the person chose or one this run wrote: a page that could ask
  // for any path would be showing any file on the disk in the file manager.
  ipcMain.handle('reveal', (_e, file) => {
    let real;
    try { real = fs.realpathSync(path.resolve(String(file))); } catch (err) { return false; }
    if (!isChosen(real) && !allowed.has(real) && !produced.has(real)) return false;
    shell.showItemInFolder(real);
    return true;
  });

  // Takes no argument on purpose. A handler that accepts a URL and passes it
  // to the operating system hands the page whatever the OS will open, which
  // is a great deal more than a web address. There is one destination and it
  // is written here.
  ipcMain.handle('open-site', () => shell.openExternal('https://ponderdev.com'));

  // The skill that ships with the app, for the start screen's Copy skill. Read
  // here because the page has no filesystem.
  ipcMain.handle('skill-text', () => fsp.readFile(path.join(__dirname, '..', 'agents', 'skills', 'justcolor', 'SKILL.md'), 'utf8'));
  ipcMain.handle('open-how-it-works', () => shell.openExternal('https://ponderdev.com/tools/just-color/how-it-works'));

  // The GPL wants its notices readable by whoever has the app, not just by
  // whoever finds the repo, so they open in a local window of their own. Also
  // a local file, also no network.
  ipcMain.handle('open-licences', () => {
    if (licenceWindow && !licenceWindow.isDestroyed()) return licenceWindow.focus();
    licenceWindow = new BrowserWindow({
      width: 720,
      height: 680,
      title: words.t('Licences and credits'),
      ...frame(),
      webPreferences: { contextIsolation: true, nodeIntegration: false },
    });
    dress(licenceWindow);
    licenceWindow.setMenuBarVisibility(false);
    licenceWindow.loadFile(path.join(__dirname, 'renderer', 'licenses.html'));
  });

  /* === DOMAIN IPC FOR JUST COLOR ====================================
   *
   * Everything above is shell and is the same in every tool. Everything below
   * is what Just Color does.
   *
   * The whole surface is seven channels, and none of them decides anything
   * about color. The job object the page builds is handed to the engine
   * unchanged and to the preview unchanged, which is what stops the picture on
   * screen from being one program and the file on disk from being another.
   * ==================================================================== */

  // Videos and folders, several at once. A Mac's Open window takes both; on
  // Windows and Linux one window cannot, so there it picks videos and the start
  // screen's Choose a folder (pick-folder) brings a folder in.
  ipcMain.handle('pick-video', async () => {
    const r = await dialog.showOpenDialog(win, {
      defaultPath: lastOpenDir || app.getPath('documents'),
      properties: process.platform === 'darwin' ? ['openFile', 'openDirectory', 'multiSelections'] : ['openFile', 'multiSelections'],
      filters: [{ name: words.t('Video'), extensions: VIDEO_EXTENSIONS }],
    });
    if (r.canceled || !r.filePaths.length) return [];
    lastOpenDir = path.dirname(r.filePaths[0]);
    // Choosing is what lets gather look at them, and everything downstream
    // checks against what gather then allowed.
    return choose(r.filePaths);
  });

  // Folders only, for Windows and Linux, where pick-video cannot offer them.
  ipcMain.handle('pick-folder', async () => {
    const r = await dialog.showOpenDialog(win, {
      defaultPath: lastOpenDir || app.getPath('documents'),
      properties: ['openDirectory', 'multiSelections'],
    });
    if (r.canceled || !r.filePaths.length) return [];
    lastOpenDir = r.filePaths[0];
    return choose(r.filePaths);
  });

  /*
   * What the chosen paths hold: the videos, in the order a file browser lists
   * them, each with the folder it came in with. The kit's intake does the
   * walking, so a folder means the same here as it does on the command line
   * and in every other Just tool. Only the videos it finds are allowed to be
   * played or graded, and only for paths that were chosen.
   */
  ipcMain.handle('gather', async (_e, paths) => {
    const list = (Array.isArray(paths) ? paths : []).filter((p) => typeof p === 'string' && p && isChosen(p));
    const found = await scan(list, { extensions: VIDEO_DOTTED, ours: OURS, word: RESULTS_WORD });
    allowMedia(found.files.map((f) => f.path));
    // Keyed by the real path, which is what grade looks it up by (a temporary
    // or linked folder reads differently before and after its links resolve).
    for (const f of found.files) {
      try { gathered.set(fs.realpathSync(f.path), { from: f.from, path: f.path }); } catch (err) { /* gone since the scan */ }
    }
    if (found.files[0]) lastOpenDir = path.dirname(found.files[0].path);
    return found;
  });

  /*
   * Picking a LUT, which grants nothing.
   *
   * A .cube is never served to the page as a file, so it is deliberately not
   * put through allowMedia: the page gets its contents as text through
   * read-lut and ffmpeg reads it off the disk itself. Widening the media
   * allowlist for a file the page cannot use would be permission handed out
   * for nothing.
   */
  ipcMain.handle('pick-lut', async () => {
    const r = await dialog.showOpenDialog(win, {
      defaultPath: lastOpenDir || app.getPath('documents'),
      properties: ['openFile'],
      filters: [{ name: words.t('Color LUT'), extensions: plan.LUT_EXTENSIONS.map((e) => e.slice(1)) }],
    });
    if (r.canceled || !r.filePaths.length) return null;
    lastOpenDir = path.dirname(r.filePaths[0]);
    return allowLut(r.filePaths[0]);
  });

  /** The LUTs that came with the app. Just the one, and it was generated. */
  ipcMain.handle('list-luts', () => {
    const luts = builtInLuts();
    for (const l of luts) allowLut(l.path);
    return luts;
  });

  /*
   * A .cube as text, for the preview to put on the graphics card.
   *
   * Only ever read, never written, and null rather than a throw when the file
   * has been deleted or unplugged since it was chosen: the preview going
   * ungraded is a better answer than the window coming down.
   */
  ipcMain.handle('read-lut', async (_e, file) => {
    if (!file) return null;
    requireLut(file);
    // Read off the main thread's back: a large .cube on a slow disk must not
    // hold the window up.
    try { return await fsp.readFile(String(file), 'utf8'); } catch (err) { return null; }
  });

  /*
   * Measure the footage, through the LUT if there is one.
   *
   * The LUT is passed on rather than ignored because the automatic grade is
   * derived from this measurement and the LUT runs before the grade, so
   * measuring the raw log picture would fit the correction to a picture that
   * no longer exists by the time it is applied.
   */
  ipcMain.handle('probe', async (_e, { video, lut } = {}) => {
    requireAllowed([video]);
    requireLut(lut);
    const bins = { ffprobe: binary('ffprobe'), ffmpeg: binary('ffmpeg') };
    const measurements = await engine.probe(bins, video, { lut });
    // A .cube ffmpeg cannot use is refused here, when it is chosen, in the
    // same line the command line gives. Otherwise it went through silently and
    // failed only after Grade it and the Save window, in ffmpeg's own words.
    await engine.checkLut(bins.ffmpeg, video, measurements, lut);
    return measurements;
  });

  // A picture and the length for a video's tile: only for a video the person
  // chose, and kept, so a tile drawn again does not run ffmpeg again.
  const thumbs = new Map();
  ipcMain.handle('thumbnail', async (_e, file) => {
    requireAllowed([file]);
    if (!thumbs.has(file)) {
      const got = await engine.thumbnail({ ffprobe: binary('ffprobe'), ffmpeg: binary('ffmpeg') }, file);
      thumbs.set(file, { url: got.jpeg ? 'data:image/jpeg;base64,' + got.jpeg.toString('base64') : null, duration: got.duration });
    }
    return thumbs.get(file);
  });

  ipcMain.handle('choose-output', async (_e, defaultName, job) => {
    // The page cannot see the disk, so its suggestion is only a name and may
    // be taken already. Here the name is worked out against what exists, in
    // the video's own folder, so the dialog opens beside the clip (as the
    // start screen promises) and a second export is offered a fresh name
    // instead of one the grade will then refuse.
    let suggestion = defaultName || 'graded.mp4';
    try {
      if (job && job.video) {
        requireAllowed([job.video]);
        suggestion = plan.outputPathFor(job, fs.existsSync);
      }
    } catch (err) {
      // Not a file this window was given: fall back to the bare name.
    }
    // In a flow the result goes into the flow's folder, under a free name, with no dialog.
    const inTheFlow = beltTurn && beltTurn.outputFor(path.basename(suggestion));
    if (inTheFlow) return inTheFlow;
    const r = await dialog.showSaveDialog(win, {
      defaultPath: suggestion,
      filters: plan.saveFilters(job && job.output && job.output.format),
    });
    if (r.canceled || !r.filePath) return null;
    const named = plan.nameWithExtension(r.filePath, job && job.output && job.output.format);
    refuseDeviceName(named);
    return named;
  });

  /*
   * out: the file the Save window chose, for one video named on its own. With
   * none, main works the name out itself (a run of several, or a folder): beside
   * the video as name-graded.mp4, or, for a video that came in with a folder,
   * inside that folder's new results folder under the same name it would get beside the original, unless
   * beside is set. run is a number the window gives each press of Grade it, so
   * the results folder is chosen once per folder per run.
   */
  ipcMain.handle('grade', async (_e, { job, out: chosenOut, beside, run, lossless, fullGrain } = {}) => {
    if (running) return { ok: false, error: words.t('A grade is already running') };
    if (quitConfirmed) return { ok: false, cancelled: true, error: words.t('Cancelled') };
    let out = chosenOut;
    let into = null;
    try {
      if (!job || !job.video) throw new Error(words.t('There is no video to grade yet'));
      requireAllowed([job.video]);
      requireLut(job.lut);

      let folder = null;
      // In a flow every result goes into the flow's folder, never beside the original or in a results folder.
      if (!out && beltTurn && beltTurn.active) {
        const video = fs.realpathSync(path.resolve(job.video));
        const name = path.basename(plan.outputPathFor({ ...job, video, output: { ...(job.output || {}), dir: undefined } }, () => false));
        out = beltTurn.outputFor(name);
      }
      if (!out) {
        const video = fs.realpathSync(path.resolve(job.video));
        // The path as the walk found it, beside the folder as the walk named
        // it, so the two are written the same way and mirror cleanly.
        const known = gathered.get(video) || { from: null, path: video };
        const from = known.from;
        const wantsFolder = Boolean(from) && !beside;
        if (wantsFolder) {
          if (!placing || placing.run !== run || placing.beside !== false) placing = { run, beside: false, into: new Map() };
          if (!placing.into.has(from)) placing.into.set(from, resultsFolder(from, RESULTS_WORD));
          into = placing.into.get(from);
        }
        const dir = resultDir({ path: known.path, from }, into);
        out = plan.outputPathFor({ ...job, video, output: { ...(job.output || {}), dir } }, fs.existsSync);
        folder = into;
        await fsp.mkdir(path.dirname(out), { recursive: true });
      }

      /*
       * Second of the three places the promise is kept, and the one the app
       * goes through. A save dialog will happily offer a file that already
       * exists, so the refusal has to live behind it rather than in it.
       *
       * inputPaths rather than a list written here, so that the LUT is covered
       * by the same check the video is, and so adding a third kind of input
       * later cannot leave this one checking two of them.
       */
      const sources = plan.inputPaths(job);
      if (!plan.isSafeOutput(out, sources)) {
        throw new Error(words.t('That is one of the files being read. Just Color never writes over the footage or the LUT it is reading, so pick another name.'));
      }
      refuseDeviceName(out);
      if (fs.existsSync(out)) {
        throw new Error(words.t('There is already a file with that name, and Just Color never writes over one. Pick another name.'));
      }

      const ctl = engine.control();
      running = ctl;
      // Measuring takes a while on a long clip and sends nothing of its own,
      // so say so, or the bar sits at 0 and looks stuck.
      if (win && !win.isDestroyed()) win.webContents.send('grade-progress', { stage: words.t('Measuring'), progress: 0 });
      const bins = { ffprobe: binary('ffprobe'), ffmpeg: binary('ffmpeg') };
      const measurements = await engine.probe(bins, job.video, { lut: job.lut });
      // The same refusal as when the LUT was chosen: it may have gone bad since.
      await engine.checkLut(bins.ffmpeg, job.video, measurements, job.lut);
      if (ctl.cancelled) throw Object.assign(new Error(words.t('Cancelled')), { cancelled: true });
      const made = await engine.render(binary('ffmpeg'), job, measurements, { out, ctl, lossless: Boolean(lossless) && switches.windowLossless, fullGrain: Boolean(fullGrain) }, (p) => {
        if (win && !win.isDestroyed()) win.webContents.send('grade-progress', p);
      });
      try { produced.add(fs.realpathSync(out)); if (folder) produced.add(fs.realpathSync(folder)); } catch (err) { /* moved already */ }
      return { ok: true, path: out, folder, format: made.format, note: made.note || null };
    } catch (err) {
      // Stopped or failed: a results folder made for this video and left empty
      // goes again, up to the results folder itself, so nothing empty is left.
      if (into && out) removeEmpty(path.dirname(out), into);
      if (err && err.cancelled) return { ok: false, cancelled: true, error: words.t('Cancelled') };
      return { ok: false, error: String(err.message || err) };
    } finally {
      running = null;
    }
  });

  ipcMain.handle('cancel-grade', () => {
    if (running) running.cancel();
  });
}

// CON.mp4, nul.mp4 and the other names Windows reserves for devices: a file
// cannot be made under them, and an encode sent to one is lost.
function refuseDeviceName(out) {
  if (plan.isDeviceName(out)) {
    throw new Error(words.t('Windows keeps that name for itself. Pick another name for the file.'));
  }
}

/*
 * Closing the window, Alt+F4, Cmd+Q and the quit that follows the last window
 * all come through the window's close. While a grade is running that asks
 * first; leaving means stopping the grade, and the part file goes with it.
 */
let quitConfirmed = false;
let asking = false;

function isGrading() { return Boolean(running); }

function guardClose(w) {
  w.on('close', (e) => {
    if (quitConfirmed || !running) return;
    e.preventDefault();
    if (asking) return;
    asking = true;
    dialog.showMessageBox(w, {
      type: 'question',
      buttons: [words.t('Keep grading'), words.t('Stop and quit')],
      defaultId: 0,
      cancelId: 0,
      title: 'Just Color',
      message: words.t('A video is still being graded.'),
      detail: words.t('If you quit now it is stopped and nothing is saved. Your original is not touched.'),
    }).then(async ({ response }) => {
      asking = false;
      if (response !== 1) return;
      quitConfirmed = true;
      if (running) running.cancel();
      // The grade's own clean-up removes the half-written file; give it a moment.
      for (let i = 0; i < 50 && running; i++) await new Promise((r) => setTimeout(r, 100));
      if (!w.isDestroyed()) w.close();
    }).catch(() => { asking = false; });
  });
}

function createWindow() {
  win = new BrowserWindow({
    ...fitToScreen(WINDOW_OPTIONS),
  });
  dress(win);
  guardClose(win);
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // A Linux AppImage asks once to be in the applications menu, after the page
  // has told main its language, so the question is in it.
  win.webContents.once('did-finish-load', () => {
    setTimeout(() => { offerMenuEntry({ app, dialog, win, words }).catch(() => {}); }, 1500);
  });
}

// A test sets JUST_TEST_NO_WINDOW so requiring this file registers the
// handlers without also opening a window. require.main is not this file when
// Electron 43 runs from source (npm start), so it cannot be the guard.
if (process.env.JUST_TEST_NO_WINDOW !== '1') {
  registerHandlers();
  app.whenReady().then(() => {
    serveMedia();
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}

module.exports = {
  registerHandlers, serveMedia, allowMedia, requireAllowed, mediaUrl, binary, guardClose, isGrading,
  WINDOW_OPTIONS, MEDIA_SCHEME,
  turn: () => beltTurn,
};
