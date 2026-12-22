'use strict';

/*
 * Where ffmpeg and the built-in LUT are found: the kit's one lookup
 * (src/kit/binaries.cjs), as this tool calls it.
 *
 *   node test/binaries.test.cjs
 */

const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const binaries = require('../src/kit/binaries.cjs');

const EXE = process.platform === 'win32' ? '.exe' : '';

function scratch() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'binaries-'));
}

function put(dir, name) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name + EXE);
  fs.writeFileSync(file, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  return file;
}

function withEnv(env, run) {
  const saved = { ...process.env };
  try {
    Object.assign(process.env, env);
    return run();
  } finally {
    for (const k of Object.keys(env)) {
      if (k in saved) process.env[k] = saved[k];
      else delete process.env[k];
    }
  }
}

test('the Tool Belt\'s shared ffmpeg comes before the tool\'s own copy', () => {
  const shared = scratch();
  const root = scratch();
  try {
    const theirs = put(shared, 'ffmpeg');
    put(path.join(root, 'vendor', 'ffmpeg'), 'ffmpeg');
    withEnv({ JUST_SHARED_FFMPEG: shared }, () => {
      assert.equal(binaries.binary('ffmpeg', { root, allowPath: false }), theirs);
    });
  } finally {
    for (const d of [shared, root]) fs.rmSync(d, { recursive: true, force: true });
  }
});

test('the desktop app never looks on PATH, and says its own sentence', () => {
  const root = scratch();
  const onPath = scratch();
  try {
    const theirs = put(onPath, 'ffmpeg');
    withEnv({ PATH: `${onPath}${path.delimiter}${process.env.PATH}` }, () => {
      assert.throws(() => binaries.binary('ffmpeg', { root, allowPath: false, missing: () => 'Download it again.' }), /Download it again/);
      assert.equal(binaries.binary('ffmpeg', { root, allowPath: true }).toLowerCase(), theirs.toLowerCase(), 'the command line does look there');
    });
  } finally {
    for (const d of [root, onPath]) fs.rmSync(d, { recursive: true, force: true });
  }
});

test('the built-in LUT is found in this tool\'s own folder', () => {
  const root = path.join(__dirname, '..');
  assert.equal(binaries.data('luts', { root }), path.join(root, 'luts'));
});
