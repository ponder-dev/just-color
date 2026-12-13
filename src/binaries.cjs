'use strict';

/*
 * Finding ffmpeg and ffprobe.
 *
 * The desktop app carries its own copies, because someone downloading a free
 * app should not then have to install a video encoder. The command line does
 * not: anyone using a terminal either has ffmpeg or can install it with one
 * command, and a 300MB npm package to avoid that would be rude.
 *
 * So: the bundled copy if there is one, otherwise whatever is on PATH. One
 * resolver, a flag for which of the two behaviours the caller wants.
 */

const fs = require('node:fs');
const path = require('node:path');

const EXE = process.platform === 'win32' ? '.exe' : '';

function fromDir(dir, name) {
  if (!dir) return null;
  // Platform first: linux and mac both call themselves x64, so an arch alone
  // is not enough to tell a linux binary from a mac one sitting side by side.
  for (const candidate of [
    `${name}-${process.platform}-${process.arch}${EXE}`,
    `${name}-${process.arch}${EXE}`,
    `${name}${EXE}`,
  ]) {
    const full = path.join(dir, candidate);
    // Runnable, not only present: a copy unzipped by hand without its
    // execute bit would otherwise win over a good one on PATH and fail at spawn.
    try {
      if (!fs.statSync(full).isFile()) continue;
      if (process.platform !== 'win32') fs.accessSync(full, fs.constants.X_OK);
      return full;
    } catch (err) {
      // Not here or not runnable: try the next name.
    }
  }
  return null;
}

/*
 * PATH searched here rather than by asking `which`, because minimal Linux
 * images (debian-slim, many containers) do not have `which`, and a missing
 * finder read as a missing ffmpeg. `where` on Windows had the same weakness.
 */
function fromPath(name) {
  const dirs = String(process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const full = path.join(dir, name + EXE);
    try {
      if (!fs.statSync(full).isFile()) continue;
      if (process.platform !== 'win32') fs.accessSync(full, fs.constants.X_OK);
      return full;
    } catch (err) {
      // Not here, or here and not runnable: keep looking further down PATH.
    }
  }
  return null;
}

/**
 * @param name    'ffmpeg' or 'ffprobe'
 * @param dirs    vendor directories to try first, in order
 * @param allowPath  false for the packaged app, which must not depend on the
 *                   machine having its own ffmpeg
 */
function resolve(name, dirs = [], allowPath = true) {
  for (const dir of dirs) {
    const hit = fromDir(dir, name);
    if (hit) return hit;
  }
  if (allowPath) {
    const hit = fromPath(name);
    if (hit) return hit;
  }
  const where = allowPath ? 'bundled or on PATH' : 'bundled';
  throw new Error(
    `${name} not found (${where}).\n` +
    (allowPath
      ? `Install it with your package manager, for example:\n` +
        `  arch    sudo pacman -S ffmpeg\n` +
        `  debian  sudo apt install ffmpeg\n` +
        `  mac     brew install ffmpeg`
      // Only the packaged app refuses the PATH, so the person reading this
      // downloaded a finished app and has no npm to run.
      : 'This copy of Just Color is missing part of itself. Download it again from ponderdev.com.'),
  );
}

module.exports = { resolve, fromDir, fromPath };
