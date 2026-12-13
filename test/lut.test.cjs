'use strict';

/*
 * The built-in LUT, checked as the file that actually ships.
 *
 *   node test/lut.test.cjs
 *
 * This reads luts/*.cube off the disk and parses it with the same parser the
 * preview uses, rather than importing the generator and re-running its
 * arithmetic. That is deliberate. A test that calls the generator proves the
 * generator agrees with itself; the thing worth knowing is whether the file in
 * the repository, which is what ffmpeg reads and what goes on the graphics
 * card, is any good.
 *
 * The LUT this replaced was the reason for every assertion below. It shipped
 * as a built-in with no generator anywhere in the repository, so nobody could
 * say where it came from, and independently of that it reached full white at
 * an input of 0.594 and solid black at 0.188. Roughly three stops of highlight
 * and the whole toe were being thrown away by the transform whose only job was
 * to make log footage viewable. Every check here would have failed on it.
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// preview.js is browser side and pulls in nothing, so it is loaded the way a
// window loads it: both files into one scope, in the order the page lists
// them. Its parseCube is the one the app uses, so a cube this cannot read is
// a cube the preview cannot draw, whatever ffmpeg would make of it.
const preview = (() => {
  const scope = { window: {}, console };
  vm.createContext(scope);
  for (const name of ['plan.js', 'preview.js']) {
    const file = path.join(__dirname, '..', 'src', name);
    vm.runInContext(fs.readFileSync(file, 'utf8'), scope, { filename: name });
  }
  return scope.window.JustColorPreview;
})();

const LUT_DIR = path.join(__dirname, '..', 'luts');

const files = fs.existsSync(LUT_DIR)
  ? fs.readdirSync(LUT_DIR).filter((f) => f.toLowerCase().endsWith('.cube'))
  : [];

test('there is exactly one built-in LUT, and it is the generated one', () => {
  assert.deepEqual(files, ['slog3-sgamut3cine-to-rec709.cube'],
    'Run: npm run lut. Nothing else belongs in luts/: a .cube that arrived any '
    + 'other way has no provenance, which is the whole reason this folder is generated.');
});

const cube = preview.parseCube(fs.readFileSync(path.join(LUT_DIR, files[0]), 'utf8'));

test('the file the preview reads is a whole cube, not a partial one', () => {
  // parseCube returns null rather than a short cube on purpose: a partly read
  // one draws a picture that is wrong rather than raising anything.
  assert.notEqual(cube, null, 'the shipped cube did not parse');
  assert.equal(cube.size, 33);
  assert.equal(cube.data.length, 33 * 33 * 33 * 3);
});

/*
 * Reading the neutral axis, which is where every claim about clipping lives.
 *
 * Red varies fastest in a .cube, so the grey at step i is the entry at
 * (i, i, i), and its index is i + i*size + i*size*size.
 */
const N = cube.size;
const grey = (i) => {
  const at = (i + i * N + i * N * N) * 3;
  return [cube.data[at], cube.data[at + 1], cube.data[at + 2]];
};
const code = (i) => i / (N - 1);
const axis = Array.from({ length: N }, (_, i) => grey(i));

test('grey in is grey out, so the conversion has no cast of its own', () => {
  for (let i = 0; i < N; i++) {
    const [r, g, b] = axis[i];
    // A tolerance of one part in a thousand, which is four times finer than
    // the eight bits per channel the preview uploads the cube at.
    assert.ok(Math.abs(r - g) < 0.001 && Math.abs(g - b) < 0.001,
      `code ${code(i).toFixed(4)} came out ${r}, ${g}, ${b}, which is not neutral`);
  }
});

test('every value is inside the range, so nothing wrapped or went negative', () => {
  for (let i = 0; i < cube.data.length; i++) {
    const v = cube.data[i];
    assert.ok(Number.isFinite(v) && v >= 0 && v <= 1, `entry ${i} is ${v}`);
  }
});

test('it never goes backwards, so no input range is folded onto another', () => {
  for (let i = 1; i < N; i++) {
    assert.ok(axis[i][0] >= axis[i - 1][0],
      `code ${code(i).toFixed(4)} is darker than ${code(i - 1).toFixed(4)}`);
  }
});

test('black stays black and the top of the range reaches white', () => {
  assert.equal(axis[0][0], 0);
  assert.equal(axis[N - 1][0], 1);
});

/* ---------- the two faults in the LUT this replaces ---------- */

test('the highlights are not clipped, which the LUT this replaces did from 0.594', () => {
  // The old one was flat at 1.0 from an input of 0.594 upwards, so roughly the
  // top three stops the camera recorded arrived as the same white.
  const at = (c) => axis[Math.round(c * (N - 1))][0];
  assert.ok(at(0.594) < 0.9, `code 0.594 came out ${at(0.594)}, which is nearly clipped`);
  assert.ok(at(0.75) < 0.98, `code 0.75 came out ${at(0.75)}`);

  // Only the very top reaches white, and the step below it is genuinely below
  // it, which is what "the shoulder lands on the ceiling" means in practice.
  assert.ok(axis[N - 2][0] < 0.999, `the step below full code is already at ${axis[N - 2][0]}`);
});

test('the shadows are not crushed, which the LUT this replaces did below 0.188', () => {
  const at = (c) => axis[Math.round(c * (N - 1))][0];
  assert.ok(at(0.188) > 0.02, `code 0.188 came out ${at(0.188)}, which is crushed`);
  assert.ok(at(0.25) > at(0.188), 'the toe is flat, so shadow detail is being thrown away');
});

test('18 percent grey lands where Rec.709 puts it', () => {
  // S-Log3 encodes 18 percent scene grey at code value 0.4107. Rec.709's own
  // transfer function puts that at 1.099 * 0.18^0.45 - 0.099, about 0.409. Mid
  // grey landing anywhere else is the difference between footage that cuts
  // against a camera set to Rec.709 and footage that does not.
  const rec709Grey = 1.099 * 0.18 ** 0.45 - 0.099;
  const nearest = Math.round(0.4107 * (N - 1));
  const got = axis[nearest][0];
  // The tolerance is the grid, not the arithmetic: 0.4107 falls between two
  // samples of a 33 cube, and this reads the nearer of the two rather than
  // interpolating, which is what the real consumers do.
  assert.ok(Math.abs(got - rec709Grey) < 0.02,
    `mid grey came out ${got.toFixed(4)}, against ${rec709Grey.toFixed(4)} for Rec.709`);
});

test('the file says where it came from, in the file itself', () => {
  // The whole point of the generator is that provenance travels with the
  // artefact. A .cube found on a disk with no header is exactly the situation
  // this replaced.
  const text = fs.readFileSync(path.join(LUT_DIR, files[0]), 'utf8');
  assert.match(text, /scripts\/make-lut\.mjs/);
  assert.match(text, /LUT_3D_SIZE 33/);
});
