'use strict';

/*
 * The command-line contract:
 * what every Just tool promises so a script, an assistant or the tool belt can
 * drive it without guessing.
 *
 *   node test/contract.test.cjs
 *
 * The first half needs nothing installed. The second makes short clips with
 * ffmpeg, bundled or on the PATH, and skips itself cleanly when there is none.
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawn, spawnSync, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CLI = path.join(__dirname, '..', 'src', 'cli.cjs');
const binaries = require('../src/kit/binaries.cjs');
let FFMPEG = null;
let FFPROBE = null;
try { FFMPEG = binaries.binary('ffmpeg', { root: path.join(__dirname, '..'), allowPath: true }); FFPROBE = binaries.binary('ffprobe', { root: path.join(__dirname, '..'), allowPath: true }); } catch (e) { FFMPEG = null; }
const REAL = Boolean(FFMPEG && FFPROBE);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'justcolor-contract-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

const parseLines = (text) => (text || '').split('\n').flatMap((l) => {
  try { const o = JSON.parse(l); return o && o.type ? [o] : []; } catch (e) { return []; }
});

function run(args, opts = {}) {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd: dir, timeout: 120000, ...opts });
  return { ...r, lines: parseLines(r.stdout) };
}

function makeClip(name, { seconds = 1, size = '320x240', sound = true } = {}) {
  const out = path.join(dir, name);
  execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc2=size=${size}:rate=25`,
    ...(sound ? ['-f', 'lavfi', '-i', 'sine=frequency=440'] : []),
    '-t', String(seconds), '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    ...(sound ? ['-c:a', 'aac'] : []), out]);
  return out;
}

/* --- needs nothing installed -------------------------------------------- */

test('--help, --version and --describe answer first and do no work', () => {
  for (const flag of ['--help', '-h', '--version', '-V', '--describe']) {
    const before = fs.readdirSync(dir).length;
    // A bad option, a missing file and an open stdin pipe that never closes:
    // none of them may get in the way, and stdin must not be waited on.
    const r = spawnSync(process.execPath, [CLI, '--no-such-option', 'missing.mp4', flag],
      { cwd: dir, encoding: 'utf8', timeout: 5000, stdio: ['pipe', 'pipe', 'pipe'] });
    assert.equal(r.status, 0, `${flag}: ${r.stderr}`);
    assert.ok(r.stdout.length > 0, `${flag} said nothing`);
    assert.equal(fs.readdirSync(dir).length, before, `${flag} wrote nothing`);
  }
});

test('--describe is the shared schema and matches --help', () => {
  const d = JSON.parse(run(['--describe']).stdout);
  assert.equal(d.schema, 'ponderdev.cli-describe/1');
  assert.equal(d.name, 'justcolor');
  assert.equal(d.command, 'justcolor');
  assert.equal(d.product, 'Just Color');
  assert.equal(d.version, require('../package.json').version);
  assert.equal(d.network, false);
  // Which kit it is built with, read from the kit's own copy, and the one kit.lock names.
  assert.equal(d.kit, require('../src/kit/scan.cjs').VERSION);
  assert.equal(d.kit, JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'kit.lock'), 'utf8')).kit);
  assert.ok(d.accepts.mediaTypes.includes('video/*'));
  assert.deepEqual(d.emits.extensions, ['.mp4', '.mov', '.mkv']);
  assert.ok(d.result.fields.output && d.result.fields.bytes && d.result.fields.input);
  assert.deepEqual(d.needs.map((n) => n.id), ['ffmpeg']);
  assert.equal(d.jobFile, undefined, 'there is no job file, so none is described');
  const help = run(['--help']).stdout;
  for (const o of d.options) for (const f of o.flags) assert.ok(help.includes(f), `--help lists ${f}`);
  for (const f of ['--json', '--dry-run', '--quiet', '--progress', '--output', '--lossless', '--describe']) {
    assert.ok(d.options.some((o) => o.flags.includes(f)), `--describe lists ${f}`);
  }
  assert.ok(!d.options.some((o) => o.flags.includes('-q')), '-q stays unused');
  assert.ok(!d.options.some((o) => o.flags.includes('--overwrite')), 'nothing here replaces an earlier output');
  assert.deepEqual(d.exitCodes.map((e) => e.code), [0, 1, 2, 3, 129, 130, 143]);
});

test('usage errors exit 2, as JSON under --json, with a done line', () => {
  const real = path.join(dir, 'there.mp4');
  fs.writeFileSync(real, 'not looked at, because every case stops first');
  for (const args of [[], ['--bogus'], ['missing.mp4'], ['a.mp4', 'b.mp4'], [real, '--look'], [real, '-q'],
    [real, '--exposure', '900'], [real, '--look', 'sepia'], [real, '-o', '-'], ['-'], [real, '-o', '--auto'],
    [real, '--format', 'mov', '-o', 'x.mp4'], [real, '--lut', 'missing.cube']]) {
    const r = run([...args, '--json']);
    assert.equal(r.status, 2, `${args.join(' ')}: ${r.stderr}`);
    assert.equal(r.lines.length, 2, `${args.join(' ')}: ${r.stdout}`);
    assert.equal(r.lines[0].type, 'error');
    assert.equal(r.lines[0].ok, false);
    assert.equal(r.lines[0].code, 'usage');
    assert.ok(r.stderr.includes(r.lines[0].message), 'the same sentence goes to stderr');
    assert.deepEqual(r.lines[1], { type: 'done', ok: false, results: 0, skipped: 0, failed: 1, exit: 2 });
  }
});

test('stdout carries nothing but JSON lines under --json', () => {
  const r = run(['--bogus', '--json']);
  for (const line of r.stdout.trim().split('\n')) assert.doesNotThrow(() => JSON.parse(line), line);
});

/* --- with ffmpeg -------------------------------------------------------- */

test('a file that is not a video is refused with exit 1 and says so', { skip: !REAL }, () => {
  const text = path.join(dir, 'notes.mp4');
  fs.writeFileSync(text, 'just some words, not a video');
  const r = run([text, '--json']);
  assert.equal(r.status, 1, r.stderr);
  assert.equal(r.lines[0].type, 'error');
  assert.equal(r.lines[0].code, 'not-a-video');
  assert.equal(r.lines[0].input, text);
  assert.equal(r.lines.at(-1).exit, 1);
});

test('--dry-run writes nothing, names the output, and numbers a taken name "name-graded 2"', { skip: !REAL }, () => {
  const clip = makeClip('dry.mp4');
  const before = fs.readdirSync(dir).sort();
  let r = run([clip, '--dry-run', '--json']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.lines[0].type, 'result');
  assert.equal(r.lines[0].dryRun, true);
  assert.equal(r.lines[0].output, path.join(dir, 'dry-graded.mp4'));
  assert.ok(Array.isArray(r.lines[0].command) && r.lines[0].command.includes('-crf'));
  assert.deepEqual(fs.readdirSync(dir).sort(), before);

  fs.writeFileSync(path.join(dir, 'dry-graded.mp4'), 'taken');
  r = run([clip, '--dry-run', '--json']);
  assert.equal(r.lines[0].output, path.join(dir, 'dry-graded 2.mp4'));
  fs.rmSync(path.join(dir, 'dry-graded.mp4'));
});

test('a real run: one result line with the file\'s size, a done line, and progress on stderr', { skip: !REAL }, () => {
  const clip = makeClip('real.mp4');
  const r = run([clip, '--exposure', '20', '--json', '--progress']);
  assert.equal(r.status, 0, r.stderr);
  const [result, done] = r.lines;
  assert.equal(result.type, 'result');
  assert.equal(result.ok, true);
  assert.equal(result.input, clip);
  assert.equal(result.output, path.join(dir, 'real-graded.mp4'));
  assert.equal(result.bytes, fs.statSync(result.output).size);
  assert.equal(result.format, 'mp4');
  assert.equal(result.lossless, false);
  assert.deepEqual(done, { type: 'done', ok: true, results: 1, skipped: 0, failed: 0, exit: 0 });
  const progress = parseLines(r.stderr).filter((l) => l.type === 'progress');
  assert.ok(progress.length > 0, 'no progress lines on stderr');
  assert.ok(progress.every((p) => p.stage === 'encode' && p.percent >= 0 && p.percent <= 100));
  // Nothing hidden left beside it.
  assert.ok(!fs.readdirSync(dir).some((f) => f.includes('.part')), 'a part file was left');
});

test('--lossless gives back exactly the frames that went in, when nothing is moved', { skip: !REAL, timeout: 120000 }, () => {
  const clip = makeClip('lossless.mp4', { sound: false });
  const r = run([clip, '--lossless', '--json']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.lines[0].lossless, true);
  const md5 = (file) => execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-map', '0:v', '-pix_fmt', 'yuv420p', '-f', 'framemd5', '-'])
    .toString().split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split(',').pop().trim());
  assert.deepEqual(md5(r.lines[0].output), md5(clip));
});

// Windows has no POSIX signals: killing a process there ends it outright.
test('a signal mid-encode exits 143 and leaves no part file', { skip: !REAL || (process.platform === 'win32' && 'no POSIX signals'), timeout: 120000 }, async () => {
  const clip = makeClip('long.mp4', { seconds: 20, size: '1280x720' });
  const before = fs.readdirSync(dir).sort();
  const child = spawn(process.execPath, [CLI, clip, '--look', 'grain', '--json', '--progress'], { cwd: dir });
  let stdout = '';
  child.stdout.on('data', (c) => { stdout += c; });
  let sent = false;
  child.stderr.on('data', (c) => {
    if (!sent && String(c).includes('"type":"progress"')) { sent = true; child.kill('SIGTERM'); }
  });
  const code = await new Promise((resolve) => child.on('close', (c) => resolve(c)));
  assert.ok(sent, 'the encode never reported progress');
  assert.equal(code, 143);
  const lines = parseLines(stdout);
  assert.equal(lines.at(-1).type, 'done');
  assert.equal(lines.at(-1).exit, 143);
  assert.deepEqual(fs.readdirSync(dir).sort(), before, 'something was left behind');
});
