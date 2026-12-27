'use strict';

/*
 * The command line, end to end.
 *
 *   node test/cli.test.cjs
 *
 * Runs the real script as a subprocess, the way somebody in a terminal would,
 * rather than calling into it, so the exit codes and the two output streams
 * are the things being checked. Tests that need real footage make it with
 * ffmpeg and skip themselves if there is none, bundled or on PATH, because the
 * arithmetic this tool has to get right is already covered by three test files
 * that need nothing installed.
 *
 * What is worth checking here and nowhere else: that the command line reaches
 * the same answer as the window. Both go through plan.js, so what is left to
 * get wrong is the wrapper, and the wrapper is where a flag can quietly parse
 * to the wrong slider or an overwrite guard can be one comparison short.
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CLI = path.join(__dirname, '..', 'src', 'cli.cjs');
const plan = require('../src/plan.js');
const binaries = require('../src/kit/binaries.cjs');

let FFMPEG = null;
try { FFMPEG = binaries.binary('ffmpeg', { root: path.join(__dirname, '..'), allowPath: true }); } catch (err) { FFMPEG = null; }
let FFPROBE = null;
try { FFPROBE = binaries.binary('ffprobe', { root: path.join(__dirname, '..'), allowPath: true }); } catch (err) { FFPROBE = null; }
const REAL = Boolean(FFMPEG && FFPROBE);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'justcolor-cli-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));

/*
 * A clip that is actually worth grading: flat, dark and slightly warm, which
 * is what log footage looks like before it is converted. testsrc2 on its own
 * is bright and fully saturated, so the automatic pass would have nothing to
 * do and a test on it would prove nothing.
 */
function makeClip(name, seconds = 3) {
  const out = path.join(dir, name);
  execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25',
    '-f', 'lavfi', '-i', 'sine=frequency=440',
    '-t', String(seconds),
    '-vf', 'eq=contrast=0.35:brightness=-0.12:saturation=0.3,colorchannelmixer=rr=1.08:bb=0.92',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '20',
    '-c:a', 'aac', '-pix_fmt', 'yuv420p', out]);
  return out;
}

const run = (args, opts = {}) =>
  execFileSync(process.execPath, [CLI, ...args],
    { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], ...opts });

// What is in the folder, so a test can prove nothing appeared or changed.
const snapshot = () => fs.readdirSync(dir).sort()
  .map((f) => `${f}:${fs.statSync(path.join(dir, f)).size}`).join('|');

/* --- help, which needs nothing installed -------------------------------- */

test('--help exits 0 and names every flag it takes', () => {
  const out = run(['--help']);
  assert.match(out, /justcolor <video>/);
  for (const flag of ['--lut', '--auto', '--look', '--format', '-o, --output', '--lossless',
    '--dry-run', '--json', '--progress', '--quiet', '-h, --help', '-V, --version', '--describe']) {
    assert.ok(out.includes(flag), `--help never mentions ${flag}`);
  }
  // -q is left unused across the family, so it cannot mean two things.
  assert.ok(!/(^|\s)-q\b/.test(out), '--help still offers -q');
});

test('every slider in plan.js is a flag, and the help says so', () => {
  // The two lists are built from the same array on purpose, so this is really
  // asking whether a slider was added to plan.js and never surfaced here.
  const out = run(['--help']);
  for (const slider of plan.SLIDERS) {
    assert.ok(out.includes(`--${slider} `), `--help never mentions --${slider}`);
  }
});

test('the help says which way round the LUT and the grade run', () => {
  // The single easiest thing to get backwards in this tool, and it produces a
  // picture that is wrong in a way that looks almost right.
  const out = run(['--help']);
  assert.match(out, /conversion LUT runs first/i);
});

test('the help makes the promise the app makes', () => {
  const out = run(['--help']);
  assert.match(out, /only ever read/);
  assert.match(out, /no network connection of any kind/);
});

test('--version is just the version', () => {
  assert.equal(run(['--version']).trim(), require('../package.json').version);
});

test('with no video at all it says how to name one and exits 2', () => {
  const r = spawnSync(process.execPath, [CLI], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /justcolor <video or folder>/);
  assert.equal(r.stdout, '');
});

test('-q is not an option, and --quiet is', () => {
  const r = spawnSync(process.execPath, [CLI, 'x.mp4', '-q'], { encoding: 'utf8' });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /Unknown option "-q"/);
});

/* --- refusing bad input, before anything is spawned --------------------- */

test('a slider off the end of its travel is refused with the range in the message', () => {
  for (const slider of plan.SLIDERS) {
    const r = spawnSync(process.execPath, [CLI, 'x.mp4', `--${slider}`, '900'], { encoding: 'utf8' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, new RegExp(`--${slider} 900`));
    assert.match(r.stderr, /-100 to 100/);
  }
});

test('a slider that is not a number is refused rather than read as zero', () => {
  const r = spawnSync(process.execPath, [CLI, 'x.mp4', '--exposure', 'quite a lot'], { encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /a number from -100 to 100/);
});

test('an unknown look or format lists the ones there are', () => {
  for (const [flag, names] of [['--look', Object.keys(plan.LOOKS)], ['--format', Object.keys(plan.OUTPUT_FORMATS)]]) {
    const r = spawnSync(process.execPath, [CLI, 'x.mp4', flag, 'sepia'], { encoding: 'utf8' });
    assert.notEqual(r.status, 0);
    for (const name of names) assert.ok(r.stderr.includes(name), `${flag} did not offer ${name}`);
  }
});

test('an unknown option says so rather than being read as the video', () => {
  const r = spawnSync(process.execPath, [CLI, 'x.mp4', '--warmth', '10'], { encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /Unknown option "--warmth"/);
});

test('two videos that are not there are named, not graded', () => {
  const r = spawnSync(process.execPath, [CLI, 'a.mp4', 'b.mp4'], { encoding: 'utf8', cwd: dir });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /No such file: a\.mp4/);
});

test('a video that is not there says which one', () => {
  const r = spawnSync(process.execPath, [CLI, path.join(dir, 'nothing.mp4')], { encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /No such file: .*nothing\.mp4/);
});

/* --- the real thing ----------------------------------------------------- */

// The one result line of a --dry-run --json run, which is the whole plan.
const planOf = (args) => {
  const lines = run([...args, '--dry-run', '--json']).trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.at(-1).type, 'done');
  assert.equal(lines.at(-1).exit, 0);
  const result = lines.find((l) => l.type === 'result');
  assert.equal(result.dryRun, true);
  return result;
};

test('--dry-run --json prints the job, the coefficients and the filter chain', { skip: !REAL }, () => {
  const src = makeClip('json.mp4');
  const before = snapshot();
  const out = planOf([src, '--exposure', '20', '--contrast', '10']);

  assert.equal(out.job.video, src);
  assert.equal(out.job.grade.exposure, 20);
  assert.equal(out.job.grade.contrast, 10);

  // The coefficients are the whole point of printing this: they are what the
  // shader would be loaded with, so two runs can be compared by their
  // arithmetic rather than by their filter strings.
  assert.equal(out.coefficients.eq.gamma, 1.15);
  assert.equal(out.coefficients.eq.contrast, 1.045);
  assert.match(out.filter, /eq=gamma=1\.150/);

  assert.ok(out.output.endsWith('-graded.mp4'), `landed on ${out.output}`);
  assert.equal(snapshot(), before, '--dry-run --json wrote something');
});

test('--auto puts the measurements on the sliders, and a flag beside it still wins', { skip: !REAL }, () => {
  const src = makeClip('auto.mp4');
  const out = planOf([src, '--auto', '--saturation', '0']);

  // Something was measured, and the automatic pass acted on it.
  assert.ok(out.measurements.stats.ylow != null, 'nothing was measured');
  assert.notDeepEqual(out.job.grade, plan.DEFAULT_GRADE, 'the automatic pass moved nothing');

  // The flag given by hand wins over the fitted value, which is the difference
  // between a starting point and a decision made for you.
  assert.equal(out.job.grade.saturation, 0);
  // Null rather than 1: a slider at zero is a stage the export leaves out of
  // the filter chain entirely, which is not the same as a stage that does
  // nothing, and costs a pass over every pixel less.
  assert.equal(out.coefficients.eq.saturation, null);
});

test('--dry-run prints the chain and the command, and writes nothing', { skip: !REAL }, () => {
  const src = makeClip('dry.mp4');
  const before = snapshot();
  const out = run([src, '--exposure', '30', '--look', 'vhs', '--dry-run']);

  assert.match(out, /Sliders/);
  assert.match(out, /exposure \+30/);
  assert.match(out, /Which works out to/);
  assert.match(out, /gamma 1\.225/);
  assert.match(out, /ffmpeg/);
  assert.match(out, /rgbashift/, 'the look never reached the command');
  assert.equal(snapshot(), before, '--dry-run wrote something');
});

test('the LUT is put in front of the grade in the command, not after it', { skip: !REAL }, () => {
  const src = makeClip('lut.mp4');
  const lut = path.join(__dirname, '..', 'luts', 'slog3-sgamut3cine-to-rec709.cube');
  const out = run([src, '--lut', lut, '--contrast', '40', '--dry-run']);
  const chain = /-vf ([^\n]*)/.exec(out)[1];
  assert.ok(chain.indexOf('lut3d') >= 0, 'no LUT in the chain');
  assert.ok(chain.indexOf('lut3d') < chain.indexOf('eq='),
    'the grade is running before the LUT, which is the one thing this must not do');
});

test('--lut builtin finds the LUT that ships without being told where it is', { skip: !REAL }, () => {
  const src = makeClip('builtin.mp4');
  const out = planOf([src, '--lut', 'builtin']);
  assert.match(out.job.lut, /slog3-sgamut3cine-to-rec709\.cube$/);
});

test('it refuses to write over the video, and over the LUT', { skip: !REAL }, () => {
  const src = makeClip('over.mp4');
  const lut = path.join(__dirname, '..', 'luts', 'slog3-sgamut3cine-to-rec709.cube');
  for (const target of [src, lut]) {
    const r = spawnSync(process.execPath, [CLI, src, '--lut', lut, '-o', target], { encoding: 'utf8' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /Refusing to write over|already exists/);
  }
  // And it is still exactly the file it was.
  assert.ok(fs.statSync(lut).size > 0);
});

test('it refuses a name that is already taken rather than replacing it', { skip: !REAL }, () => {
  const src = makeClip('taken.mp4');
  const out = path.join(dir, 'already-here.mp4');
  fs.writeFileSync(out, 'not a video, and not to be replaced');
  const r = spawnSync(process.execPath, [CLI, src, '-o', out], { encoding: 'utf8' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /already exists/);
  assert.equal(fs.readFileSync(out, 'utf8'), 'not a video, and not to be replaced');
});

test('a real grade changes the picture and leaves the original alone', { skip: !REAL }, () => {
  const src = makeClip('real.mp4', 2);
  const sizeBefore = fs.statSync(src).size;
  const out = path.join(dir, 'real-out.mp4');

  const printed = run([src, '--exposure', '40', '--saturation', '35', '-o', out, '--quiet']);
  assert.equal(printed.trim(), out, 'the path was not printed to stdout');
  assert.ok(fs.existsSync(out));
  assert.equal(fs.statSync(src).size, sizeBefore, 'the original changed size');

  // Measured rather than looked at. signalstats reports the average luma of a
  // frame, and a grade that pushed exposure up by 40 has to raise it.
  const mean = (file) => {
    const r = spawnSync(FFMPEG, ['-hide_banner', '-i', file, '-vf',
      'signalstats,metadata=print', '-frames:v', '1', '-f', 'null', '-'], { encoding: 'utf8' });
    return Number(/lavfi\.signalstats\.YAVG=([0-9.]+)/.exec(r.stderr)[1]);
  };
  const before = mean(src);
  const after = mean(out);
  assert.ok(after > before + 5,
    `the graded file averages ${after}, the original ${before}, which is not a visible change`);
});

test('nothing left behind when it refuses', { skip: !REAL }, () => {
  const src = makeClip('clean.mp4');
  const before = snapshot();
  spawnSync(process.execPath, [CLI, src, '-o', src], { encoding: 'utf8' });
  assert.equal(snapshot(), before, 'a refused run left a file behind');
});

/*
 * The refusals a Windows run turned up, each of which used to reach ffmpeg
 * and end in its own lines about the hidden part file, or, for a device name,
 * in a "Wrote" over nothing at all. Each has to be one line and leave nothing.
 */
test('a device name, a missing folder or a foreign extension is one line, before any encode', { skip: !REAL }, () => {
  const src = makeClip('refusals.mp4');
  const cases = [
    [path.join(dir, 'con.mp4'), /^con\.mp4 is a name Windows keeps for a device, so nothing would be saved\. Choose another name\.\n$/],
    [path.join(dir, 'NUL.zip'), /^NUL\.zip is a name Windows keeps for a device/],
    [path.join(dir, 'no-such-folder', 'sub', 'out.mp4'), new RegExp(`^The folder ${path.join(dir, 'no-such-folder', 'sub').replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')} does not exist\\.\\n$`)],
    [path.join(dir, 'out.zip'), /writes \.mp4, \.mov or \.mkv, so the name has to end in one of those\.\n$/],
  ];
  const before = snapshot();
  for (const [out, message] of cases) {
    const r = spawnSync(process.execPath, [CLI, src, '--auto', '-o', out], { encoding: 'utf8' });
    assert.equal(r.status, 2, out);
    assert.match(r.stderr, message);
    assert.equal(r.stdout, '');
  }
  assert.equal(snapshot(), before, 'a refused run left a file behind');
});

test('--auto on noisy camera black says it did not fit, and leaves the sliders at zero', { skip: !REAL }, () => {
  const file = path.join(dir, 'noisy-black.mp4');
  execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x101010:s=160x90:r=10:d=3',
    '-vf', 'noise=alls=3:allf=t', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file]);
  const r = spawnSync(process.execPath, [CLI, file, '--auto', '--dry-run', '--json'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /--auto did not fit this footage/);
  assert.doesNotMatch(r.stderr, /Fitted/);
  const result = r.stdout.trim().split('\n').map((l) => JSON.parse(l)).find((l) => l.type === 'result');
  assert.deepEqual(result.job.grade, plan.DEFAULT_GRADE);
});

test('a picture is named as a picture, not passed on to ffmpeg', { skip: !REAL }, () => {
  const jpg = path.join(dir, 'still.jpg');
  execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'testsrc2=size=64x64', '-frames:v', '1', jpg]);
  const broken = path.join(dir, 'broken.jpg');
  fs.writeFileSync(broken, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]));
  for (const file of [jpg, broken]) {
    const r = spawnSync(process.execPath, [CLI, file, '--auto'], { encoding: 'utf8' });
    assert.equal(r.status, 1, file);
    assert.match(r.stderr, new RegExp(`^${path.basename(file).replace('.', '\\.')} (is a still picture, not a video|could not be read)`));
    assert.equal(r.stderr.trim().split('\n').length, 1, r.stderr);
  }
});

/*
 * A .cube ffmpeg cannot use is refused in one line before any encode. The
 * window reaches the same refusal through engine.checkLut when a LUT is
 * chosen, so this guards both.
 */
test('a broken LUT is one line naming the LUT, before any encode', { skip: !REAL }, () => {
  const src = makeClip('broken-lut.mp4');
  const lut = path.join(dir, 'look-broken.cube');
  fs.writeFileSync(lut, 'LUT_3D_SIZE 2\n0 0 0\nnot a number\n');
  const before = snapshot();
  const r = spawnSync(process.execPath, [CLI, src, '--lut', lut, '--auto'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.equal(r.stderr, `ffmpeg could not read the LUT ${lut}. Check it is a 3D .cube file.\n`);
  assert.equal(snapshot(), before, 'a refused run left a file behind');
});


/* --- several videos and folders (decided 2026-11-20) --------------------- */

const kitLock = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'kit.lock'), 'utf8'));

test('--describe says which kit it is built with, and it is the one kit.lock names', () => {
  const d = JSON.parse(run(['--describe']));
  assert.equal(d.kit, kitLock.kit);
  assert.equal(d.kit, require('../src/kit/scan.cjs').VERSION);
  assert.equal(d.arguments[0].repeatable, true);
  assert.ok(d.options.some((o) => o.flags.includes('--beside')));
  assert.ok(d.exitCodes.some((e) => e.code === 3));
});

// A folder: a.mp4, sub/b.mp4, an earlier result, a hidden file, a Mac's ._ file,
// something that only looks like a video, and a note.
function makeFolder(root) {
  const folder = path.join(root, 'Beach day');
  fs.mkdirSync(path.join(folder, 'sub'), { recursive: true });
  fs.copyFileSync(makeClip('one.mp4', 1), path.join(folder, 'a.mp4'));
  fs.copyFileSync(path.join(dir, 'one.mp4'), path.join(folder, 'sub', 'b.mp4'));
  fs.copyFileSync(path.join(dir, 'one.mp4'), path.join(folder, 'old-graded.mp4'));
  fs.copyFileSync(path.join(dir, 'one.mp4'), path.join(folder, '.hidden.mp4'));
  fs.writeFileSync(path.join(folder, '._a.mp4'), 'not a video');
  fs.writeFileSync(path.join(folder, 'bad.mp4'), 'not a video either');
  fs.writeFileSync(path.join(folder, 'notes.txt'), 'words');
  return folder;
}
const tree = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { recursive: true }).map((f) => f.split(path.sep).join('/')).sort() : []);
const lines = (out) => out.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);

test('a folder is graded into a new folder beside it, mirrored, and the folder is untouched', { skip: !REAL }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'justcolor-folder-'));
  try {
    const folder = makeFolder(root);
    const before = tree(folder);
    const r = spawnSync(process.execPath, [CLI, folder, '--json'], { encoding: 'utf8' });
    const out = lines(r.stdout);
    // bad.mp4 cannot be read: the rest are still graded, and the exit says so.
    assert.equal(r.status, 3, r.stderr);
    assert.deepEqual(tree(folder), before, 'the folder itself is left as it is');
    assert.deepEqual(tree(folder + ' (graded)'), ['a-graded.mp4', 'sub', 'sub/b-graded.mp4']);
    const results = out.filter((o) => o.type === 'result');
    assert.equal(results.length, 2);
    assert.ok(results.every((o) => o.output.startsWith(folder + ' (graded)')));
    const errors = out.filter((o) => o.type === 'error');
    assert.equal(errors.length, 1);
    assert.equal(errors[0].input, path.join(folder, 'bad.mp4'));
    const done = out[out.length - 1];
    assert.deepEqual([done.type, done.results, done.failed, done.exit], ['done', 2, 1, 3]);

    // The same folder again goes into a new folder, never into the first.
    const again = spawnSync(process.execPath, [CLI, folder, '--quiet'], { encoding: 'utf8' });
    assert.equal(again.status, 3);
    assert.deepEqual(tree(folder + ' (graded) 2'), ['a-graded.mp4', 'sub', 'sub/b-graded.mp4']);

    // The folder's parent, whole: Beach day once, and not its results folders.
    const parent = spawnSync(process.execPath, [CLI, root, '--dry-run', '--json'], { encoding: 'utf8' });
    const would = lines(parent.stdout).filter((o) => o.type === 'result').map((o) => path.relative(root, o.input).split(path.sep).join('/'));
    // (bad.mp4 is taken in and fails; the earlier result and the hidden and ._ files are passed over)
    assert.deepEqual(would, ['Beach day/a.mp4', 'Beach day/sub/b.mp4']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('--beside saves each result beside its original, as name-graded', { skip: !REAL }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'justcolor-folder-'));
  try {
    const folder = makeFolder(root);
    const r = spawnSync(process.execPath, [CLI, folder, '--beside', '--quiet'], { encoding: 'utf8' });
    assert.equal(r.status, 3);
    assert.deepEqual(tree(root).filter((f) => !f.startsWith('Beach day/')), ['Beach day'], 'nothing but the folder itself is in the parent');
    assert.ok(fs.existsSync(path.join(folder, 'a-graded.mp4')));
    assert.ok(fs.existsSync(path.join(folder, 'sub', 'b-graded.mp4')));
    assert.ok(!fs.existsSync(folder + ' (graded)'), 'no results folder with --beside');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('several videos named on their own are each graded beside themselves, and -o is refused', { skip: !REAL }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'justcolor-several-'));
  try {
    fs.copyFileSync(makeClip('one.mp4', 1), path.join(root, 'x.mp4'));
    fs.copyFileSync(path.join(dir, 'one.mp4'), path.join(root, 'y.mp4'));
    const refused = spawnSync(process.execPath, [CLI, path.join(root, 'x.mp4'), path.join(root, 'y.mp4'), '-o', path.join(root, 'z.mp4')], { encoding: 'utf8' });
    assert.equal(refused.status, 2);
    assert.match(refused.stderr, /-o names one file/);
    assert.deepEqual(tree(root), ['x.mp4', 'y.mp4']);
    const r = spawnSync(process.execPath, [CLI, path.join(root, 'x.mp4'), path.join(root, 'y.mp4'), '--quiet'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(tree(root), ['x-graded.mp4', 'x.mp4', 'y-graded.mp4', 'y.mp4']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a folder with no videos in it is a usage error that starts nothing', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'justcolor-empty-'));
  try {
    fs.writeFileSync(path.join(root, 'notes.txt'), 'words');
    const r = spawnSync(process.execPath, [CLI, root], { encoding: 'utf8' });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /There are no videos in /);
    assert.deepEqual(tree(root), ['notes.txt']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

/* --- the command line, round one of the walk ---------------------------- */

// A name that exists, so the checks that come before any measuring are reached.
const junk = () => { const f = path.join(dir, 'junk.mp4'); fs.writeFileSync(f, 'not a video'); return f; };
const cli = (args, opts = {}) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', ...opts });

test('-- ends the options, so a name that starts with a dash can be given', () => {
  const r = cli(['--', '-x.mp4'], { cwd: dir });
  assert.equal(r.status, 2);
  assert.match(r.stderr, /No such file: -x\.mp4/);
  assert.doesNotMatch(r.stderr, /Unknown option/);
  // and what follows it is never an option, even one that exists
  const s = cli(['--', '--auto'], { cwd: dir });
  assert.match(s.stderr, /No such file: --auto/);
});

test('--lut builtin in a copy with no built-in LUT is a usage error, 2', () => {
  const lib = require('../src/cli.cjs');
  assert.throws(() => lib.resolveLut('builtin', [path.join(dir, 'no-luts-here')]),
    (err) => err.constructor.name === 'UsageError' && /no built-in LUT/.test(err.message));
});

test('an empty --lut or -o is refused, not dropped', () => {
  const f = junk();
  for (const args of [['--lut='], ['--lut', ''], ['--output='], ['-o', '']]) {
    const r = cli([f, ...args]);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /needs a value/, args.join(' '));
  }
});

test('-o at a folder says a file name is needed', () => {
  const f = junk();
  for (const target of [dir, `${dir}${path.sep}`, path.join(dir, 'not-yet') + path.sep]) {
    const r = cli([f, '-o', target]);
    assert.equal(r.status, 2, target);
    assert.match(r.stderr, /file name/, target);
    assert.doesNotMatch(r.stderr, /never writes over/, target);
  }
});

test('flags that do nothing say so, and --quiet keeps the saying quiet', () => {
  const f = junk();
  const a = cli([f, '--progress']);
  assert.match(a.stderr, /Note: --progress only does something with --json/);
  const b = cli([f, '--beside']);
  assert.match(b.stderr, /Note: --beside only matters with a folder or several videos/);
  const c = cli([f, '--progress', '--beside', '--quiet']);
  assert.doesNotMatch(c.stderr, /Note:/);
});

test('the dry run line for Windows runs in PowerShell, and the other lines are as before', () => {
  const lib = require('../src/cli.cjs');
  assert.equal(lib.shellQuote('C:\\Program Files\\ffmpeg.exe', 'win32'), "'C:\\Program Files\\ffmpeg.exe'");
  assert.equal(lib.shellQuote("it's $HOME `x`", 'win32'), "'it''s $HOME `x`'");
  assert.equal(lib.shellQuote('C:\\clips\\a.mp4', 'win32'), 'C:\\clips\\a.mp4');
  assert.equal(lib.shellQuote('-i', 'win32'), '-i');
  assert.equal(lib.shellQuote('a b', 'linux'), "'a b'");
  assert.equal(lib.dryCommand(['C:\\Program Files\\ffmpeg.exe', '-i', 'a b'], 'win32'), "& 'C:\\Program Files\\ffmpeg.exe' -i 'a b'");
  assert.equal(lib.dryCommand(['/f/ffmpeg', '-i', 'a b'], 'linux'), "/f/ffmpeg -i 'a b'");
});

test('the README lists exit 3 and names the window\'s button as the window does', () => {
  const readme = fs.readFileSync(path.join(__dirname, '..', 'README.md'), 'utf8');
  const exit = readme.slice(readme.indexOf('Exit status:'));
  assert.match(exit.slice(0, 700), /\*\*3\*\*/);
  assert.doesNotMatch(readme, /\*\*Auto\*\*/);
  assert.match(readme, /Fit to this footage/);
  const skill = fs.readFileSync(path.join(__dirname, '..', 'agents', 'skills', 'justcolor', 'SKILL.md'), 'utf8');
  assert.match(skill.slice(skill.indexOf('Exit codes:')), /3 /);
});

test('a source called .mp4 is given a name that is not hidden', () => {
  const out = plan.outputPath('/clips/.mp4', null, '.mp4', () => false);
  assert.equal(path.basename(out).startsWith('.'), false, out);
  assert.equal(path.basename(out), 'mp4-graded.mp4');
  assert.equal(path.basename(plan.outputPath('/clips/..', null, '.mp4', () => false)).startsWith('.'), false);
});

test('ffmpeg\'s words never reach the person, and a name is not said twice', { skip: !REAL }, () => {
  const bad = path.join(dir, 'truncated-one.mp4');
  fs.writeFileSync(bad, 'not a video');
  const good = makeClip('say-good.mp4', 2);
  const r = cli([good, bad, '--dry-run']);
  assert.match(r.stderr, /not a video file/);
  assert.doesNotMatch(r.stderr, /Invalid data|processing input|ffmpeg|ffprobe/i);
  assert.doesNotMatch(r.stderr, /truncated-one\.mp4: truncated-one\.mp4/);
  assert.equal((r.stderr.match(/truncated-one\.mp4/g) || []).length, 2, 'once in the [2/2] header and once in the reason');
});

test('a dry run of several videos that all work exits 0', { skip: !REAL }, () => {
  const a = makeClip('dry-a.mp4', 2);
  const b = makeClip('dry-b.mp4', 2);
  const r = cli([a, b, '--dry-run']);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /partly|Wrote/);
});

test('--json --progress --quiet says nothing on stderr', { skip: !REAL }, () => {
  const clip = makeClip('quiet-progress.mp4', 2);
  const r = cli([clip, '--json', '--progress', '--quiet', '-o', path.join(dir, 'quiet-progress-out.mp4')]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '');
});

test('the container follows -o, and the result says which', { skip: !REAL }, () => {
  const clip = makeClip('container.mp4', 2);
  const r = cli([clip, '--json', '-o', path.join(dir, 'container-out.mkv')]);
  assert.equal(r.status, 0, r.stderr);
  const line = JSON.parse(r.stdout.split('\n')[0]);
  assert.equal(line.format, 'mkv');
});

/* --- the frames and the sound are the original's ------------------------ */

test('the graded file has the original frames at their own times, and its sound untouched', { skip: !REAL, timeout: 120000 }, () => {
  const made = path.join(dir, 'timing-made.mp4');
  const source = path.join(dir, 'timing.mp4');
  execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25:d=2', '-f', 'lavfi', '-i', 'sine=d=2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', made]);
  // The picture starting 23 ms after the sound, between two frames of the grid.
  execFileSync(FFMPEG, ['-v', 'error', '-y', '-i', made, '-itsoffset', '0.023', '-i', made, '-map', '1:v', '-map', '0:a', '-c', 'copy', source]);
  const out = path.join(dir, 'timing-graded.mp4');
  const r = spawnSync(process.execPath, [CLI, source, '--auto', '-o', out, '--quiet'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const look = (file) => JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-count_frames', '-select_streams', 'v',
    '-show_entries', 'stream=nb_read_frames,start_time:format=duration', '-of', 'json', file], { encoding: 'utf8' }));
  const a = look(source);
  const b = look(out);
  assert.equal(b.streams[0].nb_read_frames, a.streams[0].nb_read_frames);
  assert.ok(Math.abs(Number(b.streams[0].start_time) - Number(a.streams[0].start_time)) < 0.002, `starts ${b.streams[0].start_time}, was ${a.streams[0].start_time}`);
  assert.ok(Math.abs(Number(b.format.duration) - Number(a.format.duration)) < 0.002, `lasts ${b.format.duration}, was ${a.format.duration}`);
  const sound = (file) => execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-map', '0:a', '-c', 'copy', '-f', 'streamhash', '-'], { encoding: 'utf8' });
  assert.equal(sound(out), sound(source));
});

const framesAndLength = (file) => {
  const d = JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-count_frames', '-select_streams', 'v',
    '-show_entries', 'stream=nb_read_frames:format=duration', '-of', 'json', file], { encoding: 'utf8' }));
  return { frames: Number(d.streams[0].nb_read_frames), duration: Number(d.format.duration) };
};
// One hash per sound track, over its packets as they are stored.
// Only the hash lines: newer ffmpeg builds add header lines (time base,
// software) that say nothing about the packets.
const soundOf = (file) => execFileSync(FFMPEG, ['-v', 'error', '-i', file, '-map', '0:a', '-c', 'copy', '-f', 'streamhash', '-'], { encoding: 'utf8' })
  .split('\n').filter((line) => line && !line.startsWith('#')).join('\n');
const make = (name, ...args) => {
  const out = path.join(dir, name);
  execFileSync(FFMPEG, ['-v', 'error', '-y', ...args, out]);
  return out;
};
const picture = ['-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=25'];
const tone = ['-f', 'lavfi', '-i', 'sine=r=48000'];
const h264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'];
const graded = (source, name) => {
  const out = path.join(dir, name);
  const r = spawnSync(process.execPath, [CLI, source, '--exposure', '10', '-o', out, '--json'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  return { out, result: JSON.parse(r.stdout.split('\n')[0]) };
};

test('300 frames in, 300 frames out, as long as before, with the sound packets untouched', { skip: !REAL, timeout: 120000 }, () => {
  const source = make('twelve.mp4', ...picture, ...tone, '-t', '12', ...h264, '-c:a', 'aac');
  const { out, result } = graded(source, 'twelve-out.mp4');
  assert.deepEqual(framesAndLength(source), { frames: 300, duration: 12 });
  assert.deepEqual(framesAndLength(out), { frames: 300, duration: 12 });
  assert.equal(soundOf(out), soundOf(source));
  assert.equal(result.soundReencoded, false);
  assert.equal(result.soundNote, null);
});

test('a variable frame rate keeps every frame and its length, a long still stretch at the end included', { skip: !REAL, timeout: 120000 }, () => {
  // Frames 40 ms apart, then three seconds on one of them, as a screen recording has.
  const uneven = ['-frames:v', '100', '-vf', "settb=1/1000,setpts='N*40+gte(N,98)*3000'",
    '-fps_mode', 'passthrough', '-enc_time_base:v', '1/1000', ...h264, '-bf', '0', '-c:a', 'aac'];
  for (const name of ['uneven.mp4', 'uneven.mkv']) {
    const source = make(name, ...picture, ...tone.slice(0, 3), 'sine=r=48000:d=2', ...uneven);
    const { out } = graded(source, `${name}-out.mp4`);
    const before = framesAndLength(source);
    const after = framesAndLength(out);
    // ffmpeg builds differ by a frame on where the long stretch ends (99 on
    // Linux's, 100 on the Mac's); what matters is that none is lost or added.
    assert.ok(before.frames >= 99 && before.frames <= 100, `${name} was made with ${before.frames} frames`);
    assert.equal(after.frames, before.frames, name);
    // An MKV and an MP4 count the last frame's length differently, and ffmpeg
    // builds differ on it (0.06 s on Linux's), so a different container is held
    // to the margin the export itself uses to call a file short.
    const margin = /\.mkv$/.test(name) ? 0.1 : 0.005;
    assert.ok(Math.abs(after.duration - before.duration) < margin, `${name} lasts ${after.duration}, was ${before.duration}`);
    assert.equal(soundOf(out), soundOf(source));
  }
});

test('every sound track is kept, not only one', { skip: !REAL, timeout: 120000 }, () => {
  const source = make('two-tracks.mp4', ...picture, ...tone, '-f', 'lavfi', '-i', 'sine=f=900:r=48000',
    '-map', '0:v', '-map', '1:a', '-map', '2:a', '-t', '2', ...h264, '-c:a', 'aac');
  const { out } = graded(source, 'two-tracks-out.mp4');
  assert.equal(soundOf(source).split('\n').length, 2);
  assert.equal(soundOf(out), soundOf(source));
});

test('sound the new file cannot hold is re-encoded, and the result says so', { skip: !REAL, timeout: 120000 }, () => {
  for (const [codec, ext] of [['pcm_mulaw', 'mp4'], ['flac', 'mov'], ['adpcm_ima_wav', 'mov']]) {
    const source = make(`${codec}.mkv`, ...picture, ...tone, '-t', '2', ...h264, '-c:a', codec);
    const { out, result } = graded(source, `${codec}-out.${ext}`);
    assert.equal(result.soundReencoded, true, codec);
    assert.match(result.soundNote, /re-encoded as AAC/);
    const kind = execFileSync(FFPROBE, ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', out], { encoding: 'utf8' });
    assert.equal(kind.trim(), 'aac');
    assert.equal(framesAndLength(out).frames, 50);
  }
});

/* --- faults found in 1.0.5 ----------------------------------------------- */

test('a stopped run says what was saved, not that nothing was written', { skip: !REAL || process.platform === 'win32', timeout: 120000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'justcolor-stop-'));
  try {
    const folder = path.join(root, 'two');
    fs.mkdirSync(folder);
    fs.copyFileSync(makeClip('one.mp4', 1), path.join(folder, '1.mp4'));
    fs.copyFileSync(makeClip('long.mp4', 90), path.join(folder, '2.mp4'));
    // While the second is being measured, and while it is being encoded; into
    // the folder's own results folder, and beside the originals.
    const cases = [
      { flags: ['--json'], into: `${folder} (graded)`, when: () => true },
      { flags: ['--beside'], into: folder, when: () => fs.readdirSync(folder).some((f) => f.includes('.part')) },
    ];
    for (const { flags, into, when } of cases) {
      const child = spawn(process.execPath, [CLI, folder, ...flags]);
      let out = '';
      let err = '';
      child.stdout.on('data', (c) => { out += c; });
      child.stderr.on('data', (c) => { err += c; });
      const timer = setInterval(() => {
        if (!fs.existsSync(path.join(into, '1-graded.mp4')) || !when()) return;
        clearInterval(timer);
        child.kill('SIGINT');
      }, 20);
      const code = await new Promise((resolve) => child.on('close', resolve));
      clearInterval(timer);
      assert.equal(code, 130, err);
      const said = `Stopped. 1 file was saved in ${into}.`;
      if (flags.includes('--json')) {
        assert.equal(lines(out).find((o) => o.type === 'error').message, said);
        assert.equal(lines(out).at(-1).results, 1);
      } else {
        assert.ok(err.includes(said), err);
      }
      assert.ok(!/Nothing was written/.test(out + err), out + err);
      assert.ok(fs.existsSync(path.join(into, '1-graded.mp4')), 'what was finished is kept');
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a switch written with a value does what the value says', { skip: !REAL }, () => {
  const src = makeClip('switch.mp4', 1);
  const json = (args) => lines(run([src, '--dry-run', ...args])).find((o) => o.type === 'result');
  assert.ok(Object.values(json(['--auto=false', '--json=true']).job.grade).every((v) => !v), 'auto=false leaves the sliders at zero');
  assert.ok(Object.values(json(['--auto=true', '--json']).job.grade).some(Boolean));
  assert.match(run([src, '--dry-run', '--json=false']), /^Source/);
  assert.match(run([src, '--dry-run', '--help=false', '--version=false', '--describe=false']), /^Source/);
  assert.match(run(['--help=true']), /justcolor <video>/);
  const bad = cli([src, '--auto=maybe']);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--auto is a switch/);
});

test('a folder is searched for camcorder, TV recorder and phone files too', { skip: !REAL }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'justcolor-kinds-'));
  try {
    const src = makeClip('one.mp4', 1);
    const names = ['a.mts', 'b.m2ts', 'c.ts', 'd.3gp'];
    execFileSync(FFMPEG, ['-v', 'error', '-y', '-i', src, '-c', 'copy', '-f', 'mpegts', path.join(root, 'a.mts')]);
    fs.copyFileSync(path.join(root, 'a.mts'), path.join(root, 'b.m2ts'));
    fs.copyFileSync(path.join(root, 'a.mts'), path.join(root, 'c.ts'));
    fs.copyFileSync(src, path.join(root, 'd.3gp'));
    const out = lines(run([root, '--dry-run', '--json']));
    assert.deepEqual(out.filter((o) => o.type === 'result').map((o) => path.basename(o.input)), names);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// A stand-in ffmpeg that writes down its process id and then does nothing for
// half a minute, so the stop surely lands while the clip is being read.
test('a stop while the clip is being measured ends the ffmpeg reading it', { skip: !REAL || process.platform === 'win32', timeout: 60000 }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'justcolor-orphan-'));
  try {
    const src = makeClip('orphan.mp4', 1);
    const pidFile = path.join(root, 'pid');
    fs.symlinkSync(FFPROBE, path.join(root, 'ffprobe'));
    fs.writeFileSync(path.join(root, 'ffmpeg'), `#!/bin/sh\necho $$ > '${pidFile}'\nexec sleep 30\n`, { mode: 0o755 });
    const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    for (const [signal, want] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]]) {
      fs.rmSync(pidFile, { force: true });
      const child = spawn(process.execPath, [CLI, src, '--auto', '-o', path.join(root, 'out.mp4')], { env: { ...process.env, JUST_SHARED_FFMPEG: root }, stdio: 'ignore' });
      const closed = new Promise((resolve) => child.on('close', resolve));
      let pid = 0;
      while (!pid && child.exitCode === null) {
        await new Promise((r) => setTimeout(r, 20));
        try { pid = Number(fs.readFileSync(pidFile, 'utf8')); } catch { /* not started yet */ }
      }
      child.kill(signal);
      assert.equal(await closed, want);
      for (let i = 0; i < 50 && alive(pid); i++) await new Promise((r) => setTimeout(r, 20));
      const left = alive(pid);
      if (left) process.kill(pid, 'SIGKILL');
      assert.ok(pid && !left, `${signal} left ffmpeg running`);
      assert.deepEqual(fs.readdirSync(root).sort(), ['ffmpeg', 'ffprobe', 'pid']);
    }
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a video that cannot be checked for being complete is said to be, as the window says', { skip: !REAL, timeout: 60000 }, () => {
  // A bare H.264 stream says nothing of its length or its frames.
  const file = path.join(dir, 'no-length.h264');
  execFileSync(FFMPEG, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25', '-t', '1', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-f', 'h264', file]);
  const said = /could not be checked for being complete/;
  const plain = cli([file, '-o', path.join(dir, 'no-length-a.mp4')]);
  assert.equal(plain.status, 0, plain.stderr);
  assert.match(plain.stderr, said);
  const json = cli([file, '-o', path.join(dir, 'no-length-b.mp4'), '--json']);
  assert.match(lines(json.stdout).find((o) => o.type === 'result').lengthNote, said);
});
