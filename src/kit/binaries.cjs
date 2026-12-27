/* PonderDev kit 1.9.0, built from kit/src. Do not edit: run bin/kit-sync. */
'use strict';
/*
 * Where a tool's helpers are: ffmpeg and ffprobe, and the tool's own data
 * folders (Just Sound's models, Just Color's LUTs). One lookup for every
 * tool, in the same order everywhere (bin/kit-sync puts it at src/kit/binaries.cjs).
 *
 *   1. The Tool Belt's shared copy. A tool run by the belt is a part on the
 *      belt's one runtime, and the belt keeps ONE ffmpeg for all of them; it
 *      says where in JUST_SHARED_FFMPEG (a folder). A tool's own data then
 *      lives in its part folder, which the belt names in JUST_PART_DIR.
 *   2. The copy the desktop app carries (process.resourcesPath/<folder>).
 *   3. A checkout's vendor/<folder> (npm run fetch-ffmpeg).
 *   4. For the command line only, whatever is on PATH: the npm install
 *      carries no ffmpeg. The desktop app never falls back to it, so it can't
 *      quietly run a different ffmpeg than the one it was tested with.
 *
 *   const where = require('./kit/binaries.cjs');
 *   where.binary('ffmpeg', { root: path.join(__dirname, '..'), allowPath: true })
 *   where.data('models', { root: path.join(__dirname, '..') })
 */
const fs = require('node:fs');
const path = require('node:path');

const EXE = process.platform === 'win32' ? '.exe' : '';

// The ffmpeg the tools carry on Linux is built as one whole. To read the
// station's name in a .ts, .mts or .m2ts file it asks the system to convert
// letters, and on some systems (Ubuntu 24.04, Debian 12 and 13) it then loads
// a system part made for another build and crashes, on every such file. With
// this set to a folder that isn't there it no longer picks up that part;
// other programs still find their own. Set here, before any ffmpeg starts, so
// everything a tool runs has it. A value someone set stays.
if (process.platform === 'linux' && !process.env.GCONV_PATH) process.env.GCONV_PATH = '/nonexistent';

// A tool's checkout or part folder holds vendor/ffmpeg; a packaged app holds
// resources/ffmpeg. root is the tool's own folder (the one with package.json).
function dirsFor(folder, { root, vendor = 'vendor', env = process.env } = {}) {
  const dirs = [];
  if (folder === 'ffmpeg' && env.JUST_SHARED_FFMPEG) dirs.push(env.JUST_SHARED_FFMPEG);
  if (env.JUST_PART_DIR) dirs.push(path.join(env.JUST_PART_DIR, folder), path.join(env.JUST_PART_DIR, vendor, folder));
  if (process.resourcesPath && !env.JUST_PART_DIR) dirs.push(path.join(process.resourcesPath, folder));
  if (root) dirs.push(path.join(root, vendor, folder), path.join(root, folder));
  return [...new Set(dirs)];
}

// A file that can run: on mac and linux its execute bit must be set, so an
// unrunnable copy is passed over for the next one rather than chosen.
function runnable(full) {
  try {
    if (!fs.statSync(full).isFile()) return false;
    if (process.platform !== 'win32') fs.accessSync(full, fs.constants.X_OK);
    return true;
  } catch (e) {
    return false;
  }
}

function inDir(dir, name) {
  // Platform first: linux and mac both call themselves x64, so an arch alone
  // can't tell a linux binary from a mac one sitting side by side.
  for (const candidate of [`${name}-${process.platform}-${process.arch}${EXE}`, `${name}-${process.arch}${EXE}`, `${name}${EXE}`,
    path.join(`${process.platform}-${process.arch}`, 'bin', `${name}${EXE}`), path.join('bin', `${name}${EXE}`)]) {
    const full = path.join(dir, candidate);
    if (runnable(full)) return full;
  }
  return null;
}

// PATH, walked here rather than through `where` or `which`: Windows' `where`
// looks in the current folder first, so an ffmpeg.exe planted beside the
// files a person works on would run. Only absolute folders count.
function onPath(name) {
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    if (!dir || !path.isAbsolute(dir)) continue;
    const full = path.join(dir, name + EXE);
    if (runnable(full)) return full;
  }
  return null;
}

/**
 * The path of ffmpeg or ffprobe, or null.
 *   root       the tool's own folder
 *   allowPath  true for the command line only
 */
function find(name, opts = {}) {
  for (const dir of dirsFor('ffmpeg', opts)) {
    const hit = inDir(dir, name);
    if (hit) return hit;
  }
  return opts.allowPath ? onPath(name) : null;
}

/**
 * As find, but throws a plain sentence when there is none. missing(name) gives
 * the desktop app's own words (in the window's language); the command line
 * says how to install ffmpeg.
 */
function binary(name, opts = {}) {
  const hit = find(name, opts);
  if (hit) return hit;
  if (!opts.allowPath) {
    throw new Error(opts.missing ? opts.missing(name)
      : `${name} not found in vendor/ffmpeg. From a checkout, fetch it with: npm run fetch-ffmpeg`);
  }
  throw new Error(`${name} not found (bundled or on PATH).\n` +
    'Install it with your package manager, for example:\n' +
    '  arch    sudo pacman -S ffmpeg\n' +
    '  debian  sudo apt install ffmpeg\n' +
    '  mac     brew install ffmpeg');
}

/** The first existing folder of the tool's own data (models, luts), or null. */
function data(folder, opts = {}) {
  return dirsFor(folder, opts).find((d) => fs.existsSync(d) && fs.statSync(d).isDirectory()) || null;
}

module.exports = { find, binary, data, dirsFor };
