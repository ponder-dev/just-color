'use strict';

/*
 * How a release hands over its installers.
 *
 *   node test/workflow.test.cjs
 *
 * Installers never go through artifact storage, which has a cap that blocks
 * releases. One early job drafts the release, each platform uploads its own
 * files straight to the draft, and a last job checks every file is there
 * before it publishes. If a file is missing the draft stays a draft.
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const text = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'release.yml'), 'utf8')
  .replace(/\r\n/g, '\n'); // a Windows checkout has CRLF
const code = text.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');

// One top-level job's block of lines.
function job(id) {
  const m = code.match(new RegExp('^  ' + id + ':\\n((?:(?:    .*)?\\n)+)', 'm'));
  assert.ok(m, 'release.yml has a job called ' + id);
  return m[1];
}

test('no artifact storage for installers or tools', () => {
  assert.doesNotMatch(code, /actions\/upload-artifact/);
  assert.doesNotMatch(code, /actions\/download-artifact/);
});

test('the draft is made once, early, from the kit script, and every build waits for it', () => {
  assert.match(job('draft'), /node scripts\/kit\/release\.cjs draft/);
  assert.doesNotMatch(job('draft'), /\n    if:/, 'the draft job always runs, or every build would be skipped with it');
  assert.match(job('build'), /needs: draft/);
});

test('each platform hands its own installers straight to the draft', () => {
  const b = job('build');
  assert.match(b, /node scripts\/kit\/release\.cjs hand-over \$\{\{ matrix\.name \}\} \$INSTALLERS/);
  assert.match(b, /GH_TOKEN: \$\{\{ github\.token \}\}/);
});

test('the last job checks the draft, then publishes, and npm follows it', () => {
  const r = job('release');
  assert.match(r, /needs: build/);
  assert.match(r, /node scripts\/kit\/release\.cjs publish/);
  const n = job('npm');
  assert.match(n, /needs: release/);
  assert.match(n, /release\.cjs npm-ready/);
  assert.match(n, /publish\) npm publish --access public --provenance/);
  assert.match(n, /dry-run\) npm publish --access public --dry-run/);
});

test('the download text lives in .github/release-notes.md', () => {
  const notes = fs.readFileSync(path.join(__dirname, '..', '.github', 'release-notes.md'), 'utf8');
  assert.match(notes, /JustColor-mac\.dmg/);
  assert.match(notes, /npm install -g @ponderdev\/justcolor/);
});

test('the release published event is gone, since npm now follows in the same run', () => {
  assert.doesNotMatch(code, /types: \[published\]/);
});

test('each build fetches its own ffmpeg, carried between runs by the cache', () => {
  const b = job('build');
  assert.doesNotMatch(code, /^  ffmpeg:/m);
  assert.match(b, /actions\/cache@v4/);
  assert.match(b, /key: ffmpeg-\$\{\{ matrix\.name \}\}-\$\{\{ hashFiles\('scripts\/kit\/fetch-ffmpeg\.mjs'\) \}\}/);
  // asked of the fetch script itself: a flag fetches that platform's builds and no other
  const { wanted } = require('../scripts/kit/fetch-lib.cjs');
  const fetches = (flag) => [...new Set(wanted([flag], 'none', 'none').map(([p]) => p))].join();
  const platform = { '--mac': 'darwin', '--linux': 'linux', '--win': 'win32' };
  for (const flag of ['--mac', '--linux', '--win']) {
    assert.ok(b.includes(`fetch: ${flag}`), flag);
    assert.equal(fetches(flag), platform[flag], flag);
  }
});
