/* PonderDev kit 1.4.2, built from kit/src. Do not edit: run bin/kit-sync. */
'use strict';
/*
 * kit, main side: "your turn" in a flow (CONTRACT.md section 13, kit 1.3.0).
 *
 * The tool belt starts a tool's own window with `--belt-turn <handoff.json>`.
 * This is the tool's whole half of that, written once: it reads the flag where
 * the app already reads its arguments, checks the handoff completely, lets the
 * tool admit the files through its own door, tells the page, and writes the
 * done file when the person says Done or Skip. A handoff that is not fully
 * understood is ignored and the tool starts as it always did.
 *
 *   const { create } = require('./kit/turn.cjs');
 *   const belt = create({
 *     app, ipcMain, tool: 'justcut',
 *     admit: (paths) => gatherChosen(paths),   // the tool's own dropped-file door; { paths } or an array comes back
 *     getWindow: () => win,                    // for the push when a second handoff arrives
 *     afterAnswer: () => app.quit(),           // optional: what to do once the done file is written
 *   });
 *   // a tool whose export asks for a place offers the turn's folder, with no dialog:
 *   const out = belt.outputFor(defaultName) || (await askWhere());
 *
 * Call create() before the first window is made (it only reads argv and
 * registers three handlers, so it is safe before app is ready). The page side
 * is kit/parts/turn.js; the preload hands it three functions:
 *
 *   turn: {
 *     current: () => ipcRenderer.invoke('kit:turn-current'),
 *     answer: (a) => ipcRenderer.invoke('kit:turn-answer', a),
 *     onTurn: (cb) => { const h = (_e, i) => cb(i); ipcRenderer.on('kit:turn', h); return () => ipcRenderer.removeListener('kit:turn', h); },
 *   },
 *
 * What it refuses, so a tool never acts on half a handoff: a file that is not
 * absolute, not JSON, over 1 MB or not there; another schema; a step outside
 * its count; another tool's id; no files and no web address; a file or folder
 * that does not exist; a workDir that is not a folder; a done file that is
 * not a .json beside workDir (the belt keeps both in one run folder) or that
 * lies inside workDir; a handoff file inside workDir; an input file inside
 * workDir (the tool must never write beside the originals). Unknown extra keys
 * are ignored, so the belt can add some later.
 *
 * What it writes: <done>.tmp, then a rename to <done>, so the belt never reads
 * a half-written file. Every output is checked as a real path inside workDir
 * (symlinks resolved) before anything is written; a skip carries no outputs.
 */
const fs = require('node:fs');
const path = require('node:path');

const FLAG = '--belt-turn';
const HANDOFF_SCHEMA = 'ponderdev.turn/1';
const DONE_SCHEMA = 'ponderdev.turn-done/1';
const MAX_HANDOFF_BYTES = 1024 * 1024;
const MAX_FILES = 5000;

const text = (s, max) => String(s).replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch (e) { return false; } };
const real = (p) => { try { return fs.realpathSync(p); } catch (e) { return null; } };
const inside = (base, p) => { const rel = path.relative(base, p); return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel); };

/** The handoff file named by `--belt-turn <file>` (or `--belt-turn=<file>`): null without the flag, '' with the flag and no file. */
function flagFile(argv) {
  const list = Array.isArray(argv) ? argv.map(String) : [];
  for (let i = 0; i < list.length; i++) {
    if (list[i] === FLAG) return list[i + 1] !== undefined && !list[i + 1].startsWith('--') ? list[i + 1] : '';
    if (list[i].startsWith(FLAG + '=')) return list[i].slice(FLAG.length + 1);
  }
  return null;
}

/**
 * Read and check a handoff completely. { ok: true, handoff } with every field
 * normalised, or { ok: false, reason } (the reason is for a log, not a person).
 * `tool` is this tool's id: a handoff for another tool is refused.
 * `allowedRoots` (optional): workDir and done must lie inside one of them.
 */
function readHandoff(file, { tool = null, allowedRoots = null } = {}) {
  const no = (reason) => ({ ok: false, reason });
  if (typeof file !== 'string' || !file || !path.isAbsolute(file)) return no('the handoff file is not an absolute path');
  let raw;
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return no('the handoff is not a file');
    if (st.size > MAX_HANDOFF_BYTES) return no('the handoff is too large');
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) { return no('the handoff could not be read'); }
  let o;
  try { o = JSON.parse(raw); } catch (e) { return no('the handoff is not JSON'); }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return no('the handoff is not an object');
  if (o.schema !== HANDOFF_SCHEMA) return no('another schema');

  const flow = typeof o.flow === 'string' ? text(o.flow, 200) : '';
  if (!flow) return no('no flow name');
  if (!Number.isInteger(o.step) || !Number.isInteger(o.of) || o.step < 1 || o.of < o.step || o.of > 1000) return no('the step is not inside its count');
  if (typeof o.tool !== 'string' || !o.tool) return no('no tool id');
  if (tool && o.tool !== tool) return no('the handoff is for another tool');

  let address = null;
  if (o.address !== undefined && o.address !== null) {
    if (typeof o.address !== 'string' || o.address.length > 2000 || !/^https?:\/\/[^\s]+$/i.test(o.address)) return no('the address is not a web address');
    address = o.address;
  }
  if (!Array.isArray(o.files) || o.files.length > MAX_FILES) return no('files is not a list');
  if (!o.files.length && !address) return no('no files and no address');
  const files = [];
  for (const f of o.files) {
    if (typeof f !== 'string' || !path.isAbsolute(f) || f.includes('\u0000')) return no('a file is not an absolute path');
    if (!fs.existsSync(f)) return no('a file is not there');
    files.push(f);
  }
  const args = o.args === undefined ? [] : o.args;
  if (!Array.isArray(args) || args.length > 500 || args.some((a) => typeof a !== 'string' || a.length > 4000)) return no('args is not a list of words');
  const restIn = o.rest === undefined ? [] : o.rest;
  if (!Array.isArray(restIn) || restIn.length > 200) return no('rest is not a list');
  const rest = [];
  for (const r of restIn) {
    if (!r || typeof r !== 'object' || typeof r.tool !== 'string' || !r.tool || r.tool.length > 80) return no('a step after this one is not understood');
    rest.push({ tool: r.tool, mode: r.mode === 'turn' ? 'turn' : 'auto' });
  }

  if (typeof o.workDir !== 'string' || !path.isAbsolute(o.workDir) || !isDir(o.workDir)) return no('workDir is not a folder that exists');
  if (typeof o.done !== 'string' || !path.isAbsolute(o.done) || !/\.json$/i.test(o.done)) return no('done is not an absolute .json path');
  const workReal = real(o.workDir);
  const doneDir = real(path.dirname(o.done));
  if (!workReal || !doneDir) return no('the done file\'s folder is not there');
  if (path.dirname(workReal) !== doneDir) return no('done is not beside workDir');
  if (fs.existsSync(o.done) && isDir(o.done)) return no('done is a folder');
  if (Array.isArray(allowedRoots) && allowedRoots.length) {
    const roots = allowedRoots.map(real).filter(Boolean);
    if (!roots.some((r) => workReal === r || inside(r, workReal))) return no('workDir is not in an allowed place');
  }
  const handoffReal = real(file);
  if (handoffReal && inside(workReal, handoffReal)) return no('the handoff lies inside workDir');
  for (const f of files) {
    const r = real(f);
    if (r && (r === workReal || inside(workReal, r))) return no('an input file lies inside workDir');
  }
  return { ok: true, handoff: { flow, step: o.step, of: o.of, tool: o.tool, files, address, args, workDir: o.workDir, done: o.done, rest } };
}

/** The handoff in an argument list: null without the flag; { ok, handoff | reason } with it. */
function parseArgv(argv, opts) {
  const file = flagFile(argv);
  if (file === null) return null;
  return readHandoff(file ? path.resolve(file) : file, opts);
}

/**
 * Write the done file: `<done>.tmp` in the same folder, then a rename. Every
 * output must be a real file or folder strictly inside workDir (symlinks
 * resolved); one that is not stops everything, and nothing is written. A skip
 * carries no outputs. Returns { ok: true, file, outputs } or { ok: false, code, reason }
 * with code 'status', 'outside', 'missing' or 'write'.
 */
function writeDone(handoff, { status, outputs = [], note = '' } = {}) {
  const no = (code, reason) => ({ ok: false, code, reason });
  if (status !== 'done' && status !== 'skipped') return no('status', 'status is done or skipped');
  const list = [];
  if (status === 'done') {
    const base = real(handoff.workDir);
    if (!base) return no('missing', 'workDir is not there');
    for (const p of Array.isArray(outputs) ? outputs : []) {
      if (typeof p !== 'string' || !path.isAbsolute(p)) return no('outside', 'an output is not an absolute path');
      const r = real(p);
      if (!r) return no('missing', `an output is not there (${path.basename(String(p))})`);
      if (!inside(base, r)) return no('outside', 'an output is outside workDir');
      if (!list.includes(r)) list.push(r);
    }
  }
  const body = { schema: DONE_SCHEMA, status, outputs: list };
  const said = typeof note === 'string' ? text(note, 200) : '';
  if (said) body.note = said;
  const tmp = handoff.done + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(body, null, 2) + '\n');
    fs.renameSync(tmp, handoff.done);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch (x) { /* nothing half-written is left to read */ }
    return no('write', 'the done file could not be written');
  }
  return { ok: true, file: handoff.done, outputs: list };
}

/** A free name for a result inside workDir: "clip.mp4", then "clip 2.mp4"... */
function freeName(dir, name) {
  const clean = path.basename(String(name || 'result')).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_') || 'result';
  const ext = path.extname(clean);
  const stem = clean.slice(0, clean.length - ext.length) || 'result';
  let out = path.join(dir, stem + ext);
  for (let i = 2; fs.existsSync(out); i++) out = path.join(dir, `${stem} ${i}${ext}`);
  return out;
}

function create({ app = null, ipcMain = null, tool = null, admit, getWindow = () => null, afterAnswer = null, allowedRoots = null, argv = process.argv } = {}) {
  const state = { handoff: null, ready: Promise.resolve(null), info: null, delivered: false, answered: false };

  // Take a handoff from an argument list. Without the flag, or with a handoff
  // that is not understood completely, nothing changes and the tool starts as it always did.
  function take(args) {
    const parsed = parseArgv(args, { tool, allowedRoots });
    if (!parsed || !parsed.ok) return false;
    const h = parsed.handoff;
    state.handoff = h;
    state.answered = false;
    state.delivered = false;
    state.ready = (async () => {
      let admitted = null;
      try { admitted = typeof admit === 'function' ? await admit(h.files.slice()) : { paths: h.files.slice() }; } catch (e) { admitted = { paths: [] }; }
      const paths = Array.isArray(admitted) ? admitted : (admitted && Array.isArray(admitted.paths) ? admitted.paths : []);
      state.info = {
        flow: h.flow, step: h.step, of: h.of, tool: h.tool, address: h.address, args: h.args, rest: h.rest,
        workDir: h.workDir, files: paths.filter((p) => typeof p === 'string'), admitted: Array.isArray(admitted) ? null : admitted,
      };
      return state.info;
    })();
    return true;
  }

  const first = take(argv);

  if (ipcMain) {
    // The page asks as it loads. Told once with its files: a page that reloads
    // (a language switch) gets the banner back and no files again.
    ipcMain.handle('kit:turn-current', async () => {
      if (!state.handoff || state.answered) return null;
      const info = await state.ready;
      if (!info) return null;
      const again = state.delivered;
      state.delivered = true;
      return again ? { ...info, files: [], admitted: null, again: true } : info;
    });
    ipcMain.handle('kit:turn-answer', (_e, a) => {
      if (!state.handoff || state.answered) return { ok: false, code: 'already' };
      const r = writeDone(state.handoff, a && typeof a === 'object' ? a : {});
      if (!r.ok) return { ok: false, code: r.code };
      state.answered = true;
      if (typeof afterAnswer === 'function') { try { afterAnswer(r); } catch (e) { /* the answer is written; the tool's own tidying is its own */ } }
      return { ok: true, outputs: r.outputs };
    });
  }
  // A tool that keeps one window and a single-instance lock gets the second
  // handoff here, and the open window takes it.
  if (app && typeof app.on === 'function') {
    app.on('second-instance', (_e, args) => {
      if (!take(args)) return;
      const win = getWindow();
      state.ready.then((info) => {
        if (!info || !win || (win.isDestroyed && win.isDestroyed())) return;
        state.delivered = true;
        win.webContents.send('kit:turn', info);
        if (win.isMinimized && win.isMinimized()) win.restore();
        if (win.focus) win.focus();
      });
    });
  }

  return {
    take,
    get started() { return first; },
    get active() { return Boolean(state.handoff) && !state.answered; },
    get handoff() { return state.handoff; },
    get workDir() { return state.handoff && !state.answered ? state.handoff.workDir : null; },
    ready: () => state.ready,
    /** In a turn: a free path for a result inside workDir, no dialog. Otherwise null. */
    outputFor: (name) => (state.handoff && !state.answered ? freeName(state.handoff.workDir, name) : null),
    /** For a test, or a tool answering without the page. */
    answer: (a) => {
      if (!state.handoff || state.answered) return { ok: false, code: 'already' };
      const r = writeDone(state.handoff, a);
      if (r.ok) state.answered = true;
      return r;
    },
  };
}

module.exports = { create, parseArgv, readHandoff, writeDone, freeName, flagFile, FLAG, HANDOFF_SCHEMA, DONE_SCHEMA };
