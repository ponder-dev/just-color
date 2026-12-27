'use strict';

/*
 * The promise: your video and your LUT are only ever read.
 *
 *   node test/safety.test.cjs
 *
 * Just Color writes in one place, the path outputPath returns. So the promise
 * reduces to a single claim: it can never be a file the job reads from, and it
 * can never be a file that already exists. This tries hard to make it be.
 *
 * The engine enforces the same rule again on its own side, and it does it by
 * calling isSafeOutput, so this file is testing the thing both of them rely on
 * rather than a description of it.
 *
 * The last few tests read the shipped source back as text. plan.js and
 * preview.js are meant to have no way of reaching a disk or a network at all,
 * and none of the three files is meant to be able to reach a network. Checking
 * that against the code that ships is what stops it quietly stopping being
 * true as they grow.
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const plan = require('../src/plan.js');
const engine = require('../src/engine.cjs');

// plan.js joins paths itself, keeping the folder's own separator, so tests on
// a POSIX-style folder compare with POSIX joins on every platform.
const posix = path.posix;
const DIR = '/tmp/some folder';

// Names chosen to collide if the naming rule were sloppy: ones that already
// look like our output, ones differing only by case, ones already carrying the
// numbered suffix the collision handler adds, and ones with barely any name at
// all to build from.
const NASTY = [
  'clip.mp4', 'clip-graded.mp4', 'clip-graded 2.mp4', 'clip-graded 999.mp4',
  'clip-graded-graded.mp4', 'CLIP.MP4', 'Clip-Graded.mp4', 'clip.MP4', 'CLIP-GRADED 2.MP4',
  'a.mp4', '-graded.mp4', 'graded.mp4', '.mp4', 'no-extension', '',
  'two.dots.mp4', 'spaces everywhere.mp4', 'ünïcodé.mp4', "quote'name.mp4",
  'clip.mov', 'clip.MOV', 'clip.mkv', 'clip.cube', 'clip-graded.cube',
];

test('the output is never the video, whatever it is called', () => {
  for (const name of NASTY) {
    for (const ext of ['.mp4', '.mov', '.mkv']) {
      const source = posix.join(DIR, name);
      const out = plan.outputPath(source, DIR, ext);
      assert.notEqual(out, source, `${name} -> ${out}`);
      assert.notEqual(out.toLowerCase(), source.toLowerCase(),
        `${name} -> ${out} differs only by case, which is the same file on a mac`);
      assert.equal(plan.isSafeOutput(out, [source]), true, `${name} -> ${out}`);
    }
  }
});

test('the output is never the LUT either, not just the video', () => {
  // A job reads two files, and the one the output is named after is only the
  // first of them. The other has to be just as untouchable, and a LUT somebody
  // spent money on is not a file to be casual with.
  const inputs = NASTY.map((n) => posix.join(DIR, n)).filter((p) => p !== DIR);
  for (const name of NASTY) {
    for (const ext of ['.mp4', '.mov']) {
      const out = plan.outputPath(posix.join(DIR, name), DIR, ext, () => false, inputs);
      assert.equal(plan.isSafeOutput(out, inputs), true, `${name} -> ${out}`);
    }
  }
});

test('it stays away even when every name it tries is taken', () => {
  for (const name of NASTY) {
    const source = posix.join(DIR, name);
    // Claim every path in the world exists, so the collision loop runs out.
    const out = plan.outputPath(source, DIR, '.mp4', () => true);
    assert.notEqual(out, source);
    assert.notEqual(out.toLowerCase(), source.toLowerCase());
    assert.equal(posix.dirname(out), DIR, 'and it still lands where it was asked to');
  }
});

test('a taken name is numbered up until one is free', () => {
  const taken = new Set([
    posix.join(DIR, 'clip-graded.mp4'),
    posix.join(DIR, 'clip-graded 2.mp4'),
    posix.join(DIR, 'clip-graded 3.mp4'),
  ]);
  const out = plan.outputPath(posix.join(DIR, 'clip.mp4'), DIR, '.mp4', (p) => taken.has(p));
  assert.equal(out, posix.join(DIR, 'clip-graded 4.mp4'));
});

test('a video that already looks like an output gets its own name, not the same one', () => {
  const source = posix.join(DIR, 'clip-graded.mp4');
  const out = plan.outputPath(source, DIR, '.mp4');
  assert.equal(out, posix.join(DIR, 'clip-graded-graded.mp4'));
  assert.notEqual(out, source);
});

test('a name that differs only by case is treated as the same file', () => {
  // macOS and Windows are both case insensitive by default, so returning
  // clip-graded.mp4 while CLIP-GRADED.MP4 sits in the folder is an overwrite,
  // and the person loses the file they already had.
  const inputs = [posix.join(DIR, 'CLIP-GRADED.MP4')];
  const out = plan.outputPath(posix.join(DIR, 'clip.mp4'), DIR, '.mp4', () => false, inputs);
  assert.equal(out, posix.join(DIR, 'clip-graded 2.mp4'));
  assert.notEqual(out.toLowerCase(), inputs[0].toLowerCase());
});

test('it lands where it was told to, not beside the video', () => {
  assert.equal(posix.dirname(plan.outputPath('/tmp/somewhere else/clip.mp4', DIR, '.mp4')), DIR);
});

test('with no folder given it lands beside the video', () => {
  for (const dir of ['', null, undefined]) {
    assert.equal(plan.outputPath('/tmp/a folder/clip.mp4', dir, '.mp4'), '/tmp/a folder/clip-graded.mp4');
  }
});

test('a video with no name at all still gets somewhere safe to go', () => {
  for (const src of ['', undefined, null, '/', '   ']) {
    const out = plan.outputPath(src, DIR, '.mp4');
    assert.ok(out.length > DIR.length, `${JSON.stringify(src)} -> ${out}`);
    assert.equal(plan.isSafeOutput(out, [src]), true);
    assert.match(out, /\.mp4$/);
  }
});

test('a missing extension becomes one rather than a file with no suffix', () => {
  assert.match(plan.outputPath('/tmp/clip.mov', DIR, ''), /\.mp4$/);
  assert.match(plan.outputPath('/tmp/clip.mov', DIR, undefined), /\.mp4$/);
  assert.equal(plan.outputPath('/tmp/clip.mov', DIR, 'mov'), posix.join(DIR, 'clip-graded.mov'),
    'and an extension given without its dot still gets one');
});

test('windows paths keep their separator', () => {
  const out = plan.outputPath('C:\\Users\\somebody\\clip.mp4', 'C:\\Users\\somebody', '.mp4');
  assert.equal(out, 'C:\\Users\\somebody\\clip-graded.mp4');
  assert.equal(plan.isSafeOutput(out, ['C:\\Users\\somebody\\clip.mp4']), true);
});

test('isSafeOutput says no to the files it was given', () => {
  assert.equal(plan.isSafeOutput('/tmp/a.mp4', ['/tmp/a.mp4']), false);
  assert.equal(plan.isSafeOutput('/tmp/a-graded.mp4', ['/tmp/a.mp4']), true);
  assert.equal(plan.isSafeOutput('/tmp/c.cube', ['/tmp/a.mp4', '/tmp/c.cube']), false);
});

test('isSafeOutput is not fooled by how a path is written', () => {
  const input = '/tmp/folder/a.mp4';
  for (const same of [
    '/tmp/folder/a.mp4', '/tmp//folder/a.mp4', '/tmp/./folder/a.mp4',
    '/tmp/folder/A.MP4', '/TMP/FOLDER/a.mp4', '\\tmp\\folder\\a.mp4',
  ]) {
    assert.equal(plan.isSafeOutput(same, [input]), false, `${same} is the same file as ${input}`);
  }
  assert.equal(plan.isSafeOutput('/tmp/folder/a.mp4', ['/tmp/folder/a.mp4/']), false,
    'a trailing slash does not make it a different file');
});

test('isSafeOutput refuses to call nothing a safe path', () => {
  for (const nothing of ['', undefined, null, '/', 0, false]) {
    assert.equal(plan.isSafeOutput(nothing, ['/tmp/a.mp4']), false, `${JSON.stringify(nothing)}`);
  }
});

test('isSafeOutput copes with a list that is not a list', () => {
  assert.equal(plan.isSafeOutput('/tmp/out.mp4', undefined), true);
  assert.equal(plan.isSafeOutput('/tmp/out.mp4', []), true);
  assert.equal(plan.isSafeOutput('/tmp/out.mp4', '/tmp/out.mp4'), false, 'one path, not wrapped');
  assert.equal(plan.isSafeOutput('/tmp/out.mp4', [null, undefined, '', '/tmp/in.mp4']), true,
    'gaps in the list are gaps, not matches');
});

test('outputPath and isSafeOutput agree with each other, always', () => {
  // The two enforcement points have to be the same rule, or one of them is a
  // decoration. Anything outputPath hands back must pass the cheap check.
  const inputs = NASTY.map((n) => posix.join(DIR, n));
  for (const name of NASTY) {
    for (const exists of [() => false, () => true, (p) => p.includes(' 2.')]) {
      const out = plan.outputPath(posix.join(DIR, name), DIR, '.mp4', exists, inputs);
      assert.equal(plan.isSafeOutput(out, inputs), true, `${name} -> ${out}`);
    }
  }
});

test('the whole job route lands somewhere safe, in every format', () => {
  for (const name of NASTY) {
    for (const format of Object.keys(plan.OUTPUT_FORMATS)) {
      for (const exists of [() => false, () => true, (p) => p.includes('graded')]) {
        const job = {
          video: posix.join(DIR, name),
          lut: posix.join(DIR, 'clip.cube'),
          output: { dir: DIR, format },
        };
        const out = plan.outputPathFor(job, exists);
        assert.equal(plan.isSafeOutput(out, plan.inputPaths(job)), true, `${name} -> ${out}`);
      }
    }
  }
});

test('validate refuses an output path that would land on an input, whatever built it', () => {
  // outputPathFor cannot produce one, but a job can also arrive from a command
  // line or out of a saved file, and those routes never touch outputPathFor.
  for (const name of ['clip.mp4', 'CLIP.MP4', '/tmp/some folder//clip.mp4', '\\tmp\\some folder\\clip.mp4', 'grade.cube']) {
    const target = name.indexOf('/') >= 0 || name.indexOf('\\') >= 0 ? name : posix.join(DIR, name);
    const problems = plan.validate({
      video: posix.join(DIR, 'clip.mp4'),
      lut: posix.join(DIR, 'grade.cube'),
      output: { path: target },
    }, null);
    assert.ok(problems.some((p) => p.level === 'error' && /write over/.test(p.message)), `${target}`);
  }
});

// ---------- the engine enforces it again, on its own ----------

test('the engine refuses to write over the video, before it spawns anything', async () => {
  // The binary path given here does not exist. If the refusal ever stopped
  // happening first, this test would fail with something about a missing
  // program rather than passing, which is the point of using one.
  await assert.rejects(
    () => engine.render('/nowhere/no-such-ffmpeg', { video: '/clips/a.mp4' }, {}, { out: '/clips/a.mp4' }),
    /write over/,
  );
  await assert.rejects(
    () => engine.render('/nowhere/no-such-ffmpeg', { video: '/clips/a.mp4' }, {}, { out: '/CLIPS/A.MP4' }),
    /write over/,
    'and not by a name that differs only in case',
  );
});

test('the engine refuses to write over the LUT as well', async () => {
  await assert.rejects(
    () => engine.render('/nowhere/no-such-ffmpeg',
      { video: '/clips/a.mp4', lut: '/luts/convert.cube' }, {}, { out: '/luts/convert.cube' }),
    /write over/,
  );
});

test('the engine refuses a job plan.js would have refused', async () => {
  await assert.rejects(
    () => engine.render('/nowhere/no-such-ffmpeg',
      { video: '/clips/a.mp4', grade: { exposure: 900 } }, {}, { out: '/clips/a-graded.mp4' }),
    /exposure is set to 900/,
  );
});

// ---------- the two files that decide everything ----------

const DECIDERS = ['plan.js', 'preview.js'].map((name) => ({
  name,
  text: fs.readFileSync(path.join(__dirname, '..', 'src', name), 'utf8'),
}));

const ALL_SOURCES = DECIDERS.concat([{
  name: 'engine.cjs',
  text: fs.readFileSync(path.join(__dirname, '..', 'src', 'engine.cjs'), 'utf8'),
}]);

test('the decision layer cannot touch a file even if it wanted to', () => {
  // Reading the source is the point: this asserts on the code that ships
  // rather than on a promise about it. A module with no way to reach the disk
  // cannot break the rule by accident later.
  for (const { name, text } of DECIDERS) {
    assert.doesNotMatch(text, /\brequire\s*\(/, `${name}: no requires, so nothing can be pulled in`);
    assert.doesNotMatch(text, /(^|\n)\s*import[\s{]/, `${name}: and no imports either`);
    assert.doesNotMatch(text, /\bfs\./, `${name}: no filesystem`);
    assert.doesNotMatch(text, /\bprocess\./, `${name}: nothing that reads the machine it is on`);
  }
});

test('nothing here can reach a network, which is the whole point of the app', () => {
  // No network calls of any kind, no telemetry, no updater, no LUT downloads.
  // It is a claim on the front page, so it is a test rather than an intention.
  for (const { name, text } of ALL_SOURCES) {
    assert.doesNotMatch(text, /\b(fetch|XMLHttpRequest|WebSocket|EventSource|sendBeacon|axios|https?)\b/, name);
    assert.doesNotMatch(text, /\brequire\s*\(\s*['"](node:)?(http|https|net|dns|tls|dgram)['"]/, name);
    assert.doesNotMatch(text, /:\/\//, `${name}: not even a URL in a comment`);
  }
});

test('the engine pulls in nothing but node itself, the plan, the cast and the HDR filter', () => {
  // No Electron. The whole grading path has to run from a plain node script,
  // or there is no command line tool and no way to test any of this.
  const { text } = ALL_SOURCES.find((s) => s.name === 'engine.cjs');
  const required = [...text.matchAll(/\brequire\s*\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
  assert.deepEqual(required.sort(), ['./cast.js', './kit/hdr.cjs', './plan.js', 'node:child_process', 'node:fs', 'node:path']);

  // Named rather than left to the list above, because Electron can also be
  // reached through a preload or a global, and the word appearing in a comment
  // explaining that it is not used should not fail this.
  for (const { name, text: src } of ALL_SOURCES) {
    assert.doesNotMatch(src, /require\s*\(\s*['"]electron/i, `${name}: no Electron`);
    assert.doesNotMatch(src, /\b(ipcMain|ipcRenderer|BrowserWindow|contextBridge|app\.getPath)\b/,
      `${name}: and nothing that only exists inside it`);
  }
});

test('both browser side files load on their own, and export something guarded', () => {
  for (const { name, text } of DECIDERS) {
    assert.match(text, /typeof module !== 'undefined' && module\.exports/,
      `${name}: the export has to be guarded, or a <script> tag throws`);
    assert.match(text, /^'use strict';/, name);
  }
  assert.ok(Object.keys(require('../src/plan.js')).length > 10);
});

test('both files also load together, as two script tags in one window', () => {
  /*
   * Two <script> tags share one global lexical scope, so a `const` declared at
   * the top of both files is not a shadowed variable, it is a SyntaxError that
   * stops the second file loading at all. Two sibling apps hit exactly this,
   * with a variable called `api` at the top of two files. Running them into one
   * scope here is the only way to see it, because the node side gives each file
   * a module scope of its own and never notices.
   */
  const scope = { window: {}, console };
  vm.createContext(scope);
  for (const { name, text } of DECIDERS) {
    assert.doesNotThrow(() => vm.runInContext(text, scope, { filename: name }), `${name} clashed`);
  }
  assert.deepEqual(Object.keys(scope.window).sort(), ['JustColorPlan', 'JustColorPreview']);
  assert.ok(Object.keys(scope.window.JustColorPlan).length > 10, 'and the window gets the whole api');
  assert.ok(Object.keys(scope.window.JustColorPreview).length > 5);
  assert.equal(typeof scope.module, 'undefined', 'nothing left a module object behind');
});

test('the two files load in either order, so a page cannot list them wrongly', () => {
  // preview.js needs plan.js, and looks for it when it is used rather than
  // when it loads, precisely so that this cannot be a startup failure nobody
  // reproduces.
  const scope = { window: {}, console };
  vm.createContext(scope);
  for (const { name, text } of DECIDERS.slice().reverse()) {
    assert.doesNotThrow(() => vm.runInContext(text, scope, { filename: name }), `${name} failed`);
  }
  assert.equal(typeof scope.window.JustColorPreview.jobUniforms({}, {}), 'object');
});

test('the shader and the filter builder are driven from one table, not two', () => {
  /*
   * The one structural claim worth asserting on the source itself. If either
   * side ever grows its own copy of a response number, the two implementations
   * of the grade start drifting again, and every test comparing them keeps
   * passing because both were changed to match.
   */
  const preview = ALL_SOURCES.find((s) => s.name === 'preview.js').text;
  const engineText = ALL_SOURCES.find((s) => s.name === 'engine.cjs').text;
  for (const value of Object.values(plan.RESPONSE)) {
    assert.ok(!preview.includes(`* ${value}`), `preview.js has ${value} written into it`);
    assert.ok(!engineText.includes(`* ${value}`), `engine.cjs has ${value} written into it`);
  }
});

test('nothing in here is written about or named after any one person', () => {
  // This code came from an app built around one named person, whose name was
  // in a preset, in the comments and in several other files that compared
  // against it by string. None of that comes over.
  for (const { name, text } of ALL_SOURCES) {
    assert.doesNotMatch(text, /\b(he|him|his|she|her|hers)\b/i, `${name}: no gendered pronouns`);
    assert.doesNotMatch(text, /[\w.+-]+@[\w-]+\.[\w.]+/, `${name}: no email addresses`);
    assert.doesNotMatch(text, /\u2014/, `${name}: no em dashes, they read as machine written`);
    assert.doesNotMatch(text, /\/Users\/|\/home\/[a-z]/, `${name}: no path off one machine`);
  }
});

test('a name Windows keeps for a device is caught, with or without an extension', () => {
  for (const name of ['con.mp4', 'CON', 'nul.zip', 'Aux.mp4', 'prn.mkv', 'com1.mov', 'LPT9', 'nul. ', 'aux.mp4..',
    'C:\\clips\\con.mp4', '/tmp/clips/NUL.mp4']) {
    assert.equal(plan.isDeviceName(name), true, name);
  }
  for (const name of ['console.mp4', 'icon.mp4', 'com0.mp4', 'com10.mp4', 'lpt.mp4', 'nul-graded.mp4',
    'con/clip.mp4', '', null]) {
    assert.equal(plan.isDeviceName(name), false, String(name));
  }
});
