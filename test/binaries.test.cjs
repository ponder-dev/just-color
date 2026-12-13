'use strict';

/*
 * Finding ffmpeg: the bundled copy first and only if it can run, then PATH,
 * searched by walking it rather than by asking which or where.
 *
 *   node test/binaries.test.cjs
 */

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const binaries = require('../src/binaries.cjs');

const win = process.platform === 'win32';
const EXE = win ? '.exe' : '';

function scratch() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'binaries-'));
}

function put(dir, name, mode) {
  const file = path.join(dir, name + EXE);
  fs.writeFileSync(file, '#!/bin/sh\nexit 0\n');
  if (!win) fs.chmodSync(file, mode);
  return file;
}

function clean(...dirs) {
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
}

test('a file in the bundled folder that cannot run is skipped', { skip: win && 'no execute bit on Windows' }, () => {
  const bundled = scratch();
  const onPath = scratch();
  const saved = process.env.PATH;
  try {
    put(bundled, 'ffmpeg', 0o644);
    const good = put(onPath, 'ffmpeg', 0o755);
    assert.equal(binaries.fromDir(bundled, 'ffmpeg'), null);
    process.env.PATH = onPath;
    assert.equal(binaries.resolve('ffmpeg', [bundled]), good);
  } finally {
    process.env.PATH = saved;
    clean(bundled, onPath);
  }
});

test('a runnable bundled file wins over one on PATH', () => {
  const bundled = scratch();
  const onPath = scratch();
  const saved = process.env.PATH;
  try {
    const mine = put(bundled, 'ffmpeg', 0o755);
    put(onPath, 'ffmpeg', 0o755);
    process.env.PATH = onPath;
    assert.equal(binaries.resolve('ffmpeg', [bundled]), mine);
  } finally {
    process.env.PATH = saved;
    clean(bundled, onPath);
  }
});

test('a PATH entry is found without which or where, and a folder of that name is not a program', () => {
  const dirA = scratch();
  const dirB = scratch();
  const saved = process.env.PATH;
  try {
    fs.mkdirSync(path.join(dirA, 'ffprobe' + EXE));
    const real = put(dirB, 'ffprobe', 0o755);
    // Only these two on PATH, so which and where could not have been run.
    process.env.PATH = [dirA, dirB].join(path.delimiter);
    assert.equal(binaries.fromPath('ffprobe'), real);
    assert.equal(binaries.fromPath('not-a-program-here'), null);
  } finally {
    process.env.PATH = saved;
    clean(dirA, dirB);
  }
});

test('the packaged app never looks on PATH, and nothing found is a plain error', () => {
  const empty = scratch();
  const onPath = scratch();
  const saved = process.env.PATH;
  try {
    put(onPath, 'ffmpeg', 0o755);
    process.env.PATH = onPath;
    assert.throws(() => binaries.resolve('ffmpeg', [empty], false), /not found|missing/);
  } finally {
    process.env.PATH = saved;
    clean(empty, onPath);
  }
});
