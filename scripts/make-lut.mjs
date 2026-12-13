/*
 * Generates the one LUT Just Color ships with.
 *
 *   node scripts/make-lut.mjs
 *
 * Writes luts/slog3-sgamut3cine-to-rec709.cube, a 33 cube taking Sony S-Log3
 * footage recorded in S-Gamut3.Cine and putting it into Rec.709.
 *
 * WHY THIS SCRIPT EXISTS AT ALL
 *
 * The private app Just Color was carved out of shipped a .cube file as a
 * built-in and had no generator anywhere in it. Nobody could say who made it
 * or from what. Tested against the published S-Log3 transfer function and the
 * published S-Gamut3.Cine primaries it matched neither, so it was not a Sony
 * file, which is the good answer as far as licensing goes, but its provenance
 * was still an assertion rather than something anyone could check.
 *
 * It also had a fault worth more than the paperwork. It reached full white at
 * an input of 0.594 and solid black at 0.188, so roughly the top three stops
 * and the bottom of the toe were thrown away before anybody touched a slider.
 * Footage shot in log to keep that range was having it deleted by the very
 * transform meant to make it viewable.
 *
 * So this file replaces the file. Every number below is either published by
 * the people who defined the format, or derived here from those numbers in
 * code you can read. Nothing is traced off anybody else's LUT, and there is
 * no third-party asset in this repository to have provenance doubts about.
 *
 * WHAT IT IS BUILT FROM, IN ORDER
 *
 *   1. S-Log3 decoding, from Sony's published technical summary of the curve.
 *      Code value in, scene linear reflectance out. Reproduced in SLOG3 below
 *      with the constants exactly as published.
 *
 *   2. S-Gamut3.Cine to Rec.709, derived from the two sets of published
 *      primaries by the standard route through CIE XYZ. The matrix is not
 *      copied from anywhere: it is solved from the chromaticities at the top
 *      of this file, and it is printed when the script runs so it can be
 *      checked against any published copy. Both spaces are D65, so there is
 *      no chromatic adaptation to argue about.
 *
 *   3. A tone map, which is the part that is a choice rather than a standard.
 *      The filmic curve from Hable's 2010 presentation on the lighting in
 *      Uncharted 2 is used, with its published constants. It has a toe and a
 *      shoulder, it is monotonic, and it passes through the origin exactly, so
 *      black stays black without a crushed foot.
 *
 *      Two parameters are solved for rather than guessed:
 *
 *      W, the white point of the curve, is set to the brightest scene value
 *      S-Log3 can encode at all. That is what stops the clipping: the top of
 *      the recorded range lands exactly on 1.0 instead of somewhere past it,
 *      so every stop the camera kept is still in the file at the other end.
 *
 *      The exposure is solved by bisection so that 18 percent scene grey comes
 *      out where Rec.709's own transfer function would put it. That is the one
 *      anchor everybody agrees on, and solving for it beats picking a number
 *      that looks about right on one clip.
 *
 *   4. Rec.709 encoding, the OETF from ITU-R BT.709, constants as published.
 *
 * WHAT IT DELIBERATELY DOES NOT DO
 *
 * No look, no contrast preference, no skin tone massaging. This is a
 * conversion, and it runs before the grade for exactly that reason: it puts
 * the footage into a space a person can judge, and then the sliders are how
 * the picture is made to look like anything in particular.
 *
 * Values outside the Rec.709 gamut are clipped at zero after the matrix.
 * Nothing else can be done about a saturated cyan that Rec.709 has no way of
 * representing, and pretending otherwise by desaturating everything would be a
 * look decision smuggled into a conversion.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* --- published constants ------------------------------------------------ */

/*
 * S-Log3, from Sony's published description of the curve. The two branches
 * meet at code value 171.2102946929 out of 1023, below which the curve is a
 * straight line rather than a logarithm, because a logarithm has nowhere to
 * put zero.
 */
const SLOG3 = {
  break: 171.2102946929,
  toeFloor: 95,
  midOffset: 420,
  slope: 261.5,
  greyOffset: 0.01,
  grey: 0.18,
  toeLinear: 0.01125,
  bits: 1023,
};

/*
 * Chromaticities. Sony publishes the S-Gamut3.Cine primaries; the Rec.709 ones
 * are in ITU-R BT.709.
 *
 * The blue primary has a negative y, which is not a typing mistake. The space
 * is defined by primaries sitting outside the spectral locus so that it can
 * hold colors no real filter can make, and a primary out there can have a
 * negative luminance. Green cannot: green carries most of the luminance in any
 * set of primaries, and a green with a negative y would mean adding green made
 * a picture darker. If a green with a minus in front of it ever appears here,
 * the arithmetic downstream goes visibly wrong rather than subtly wrong, and
 * the matrix printed when this script runs is where it shows: the correct one
 * is mild, with nothing much past 1.7, because S-Gamut3.Cine was chosen to sit
 * only a little outside DCI-P3.
 */
const SGAMUT3_CINE = {
  r: [0.766, 0.275],
  g: [0.225, 0.800],
  b: [0.089, -0.087],
  w: [0.3127, 0.3290],
};

const REC709 = {
  r: [0.640, 0.330],
  g: [0.300, 0.600],
  b: [0.150, 0.060],
  w: [0.3127, 0.3290],
};

/*
 * The filmic curve, with the constants as published. A is the shoulder
 * strength, B the linear strength, C the linear angle, D the toe strength, E
 * the toe numerator and F the toe denominator. They are named here rather than
 * inlined so that anybody comparing this against the source it came from can
 * do it row by row.
 */
const FILMIC = { A: 0.15, B: 0.50, C: 0.10, D: 0.20, E: 0.02, F: 0.30 };

// How many samples on a side. 33 is what a .cube conventionally carries, and
// both consumers of this file interpolate between the samples: ffmpeg's lut3d
// and the preview's 3D texture are both trilinear.
const SIZE = 33;

/* --- the transfer functions --------------------------------------------- */

/** S-Log3 code value, 0 to 1, to scene linear reflectance. */
function slog3ToLinear(code) {
  const cv = code * SLOG3.bits;
  if (cv >= SLOG3.break) {
    return (10 ** ((cv - SLOG3.midOffset) / SLOG3.slope)) * (SLOG3.grey + SLOG3.greyOffset)
      - SLOG3.greyOffset;
  }
  return (cv - SLOG3.toeFloor) * SLOG3.toeLinear / (SLOG3.break - SLOG3.toeFloor);
}

/** The Rec.709 opto-electronic transfer function, from ITU-R BT.709. */
function rec709Encode(linear) {
  const v = Math.max(0, linear);
  return v < 0.018 ? 4.5 * v : 1.099 * v ** 0.45 - 0.099;
}

/* --- the matrix, solved rather than copied ------------------------------ */

function multiply(a, b) {
  const out = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      out[i][j] = a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j];
    }
  }
  return out;
}

function apply(m, v) {
  return [
    m[0][0] * v[0] + m[0][1] * v[1] + m[0][2] * v[2],
    m[1][0] * v[0] + m[1][1] * v[1] + m[1][2] * v[2],
    m[2][0] * v[0] + m[2][1] * v[1] + m[2][2] * v[2],
  ];
}

function invert(m) {
  const [[a, b, c], [d, e, f], [g, h, i]] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-12) throw new Error('a set of primaries that does not span a space');
  return [
    [(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det],
    [(f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det],
    [(d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det],
  ];
}

// A chromaticity is a direction in XYZ with the brightness divided out, so it
// comes back as a vector normalised to Y of one.
function xyzOf([x, y]) {
  return [x / y, 1, (1 - x - y) / y];
}

/**
 * The matrix taking linear RGB in a set of primaries to CIE XYZ.
 *
 * The primaries give the direction of each channel in XYZ but say nothing
 * about how much of each makes white, so the scale factors are solved from the
 * requirement that all three at full give the white point.
 */
function rgbToXyz({ r, g, b, w }) {
  const R = xyzOf(r);
  const G = xyzOf(g);
  const B = xyzOf(b);
  const primaries = [
    [R[0], G[0], B[0]],
    [R[1], G[1], B[1]],
    [R[2], G[2], B[2]],
  ];
  const scale = apply(invert(primaries), xyzOf(w));
  return [
    [primaries[0][0] * scale[0], primaries[0][1] * scale[1], primaries[0][2] * scale[2]],
    [primaries[1][0] * scale[0], primaries[1][1] * scale[1], primaries[1][2] * scale[2]],
    [primaries[2][0] * scale[0], primaries[2][1] * scale[1], primaries[2][2] * scale[2]],
  ];
}

const TO_709 = multiply(invert(rgbToXyz(REC709)), rgbToXyz(SGAMUT3_CINE));

/* --- the tone map ------------------------------------------------------- */

function filmic(x) {
  const { A, B, C, D, E, F } = FILMIC;
  return ((x * (A * x + C * B) + D * E) / (x * (A * x + B) + D * F)) - E / F;
}

/*
 * The brightest thing S-Log3 can hold, which becomes the curve's white point.
 *
 * A code value of 1.0 decodes to about 38 times mid grey, a little under eight
 * stops of headroom. Setting the shoulder to land exactly there is the whole
 * fix for the clipping: everything the camera recorded arrives inside 0 to 1,
 * and nothing is folded flat against the top.
 */
const SCENE_CEILING = slog3ToLinear(1);

/*
 * The exposure, solved rather than chosen.
 *
 * Bisection on one condition: after the curve and the normalisation, 18 percent
 * scene grey has to come out at the value Rec.709's own transfer function gives
 * it. That is the anchor every camera manufacturer aims at, and it means mid
 * grey lands in the same place whether the footage came through this LUT or out
 * of a camera set to Rec.709 in the first place.
 *
 * Bisection rather than algebra because the normalisation depends on the
 * exposure as well, so the two move together and the closed form is longer than
 * it is worth. Sixty halvings settles it far past the precision the file is
 * written at.
 */
function greyAt(exposure) {
  const white = filmic(SCENE_CEILING * exposure);
  return filmic(SLOG3.grey * exposure) / white;
}

function solveExposure() {
  const target = SLOG3.grey; // grey in, grey out, so the Rec.709 encode agrees
  let lo = 0.01;
  let hi = 100;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (greyAt(mid) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

const EXPOSURE = solveExposure();
const WHITE_SCALE = 1 / filmic(SCENE_CEILING * EXPOSURE);

function toneMap(linear) {
  return filmic(Math.max(0, linear) * EXPOSURE) * WHITE_SCALE;
}

/* --- one sample --------------------------------------------------------- */

/**
 * One S-Log3, S-Gamut3.Cine triple in, one Rec.709 triple out.
 *
 * Exported shape of the whole transform, in the order the stages have to run:
 * decode, then change primaries, then tone map, then encode. Getting the
 * matrix and the tone map the wrong way round is the classic error here, and
 * it looks almost right, which is what makes it worth saying: the matrix is a
 * change of basis and is only meaningful on linear light, so it has to happen
 * before anything bends the curve.
 */
function convert(rgb) {
  const linear = rgb.map(slog3ToLinear);
  const in709 = apply(TO_709, linear);
  return in709.map((v) => Math.min(1, Math.max(0, rec709Encode(toneMap(v)))));
}

/* --- writing it out ----------------------------------------------------- */

const lines = [];
for (let b = 0; b < SIZE; b++) {
  for (let g = 0; g < SIZE; g++) {
    for (let r = 0; r < SIZE; r++) {
      // Red varies fastest, which is what the .cube format says and what both
      // ffmpeg's lut3d and the preview's 3D texture upload expect.
      const out = convert([r / (SIZE - 1), g / (SIZE - 1), b / (SIZE - 1)]);
      lines.push(out.map((v) => v.toFixed(6)).join(' '));
    }
  }
}

const header = [
  '# Sony S-Log3 in S-Gamut3.Cine to Rec.709.',
  '#',
  '# Generated by scripts/make-lut.mjs in the Just Color repository. Nothing',
  '# here is traced from anybody else\'s LUT: the transfer function and the two',
  '# sets of primaries are the published definitions of the formats, the matrix',
  '# is solved from those primaries in the script, and the tone map is the',
  '# filmic curve from Hable 2010 with its published constants.',
  '#',
  '# The curve\'s white point is the brightest value S-Log3 can encode, so the',
  '# whole recorded range arrives inside 0 to 1 and no highlight is clipped.',
  '# The exposure is solved so that 18 percent grey lands where Rec.709 puts it.',
  '#',
  `# ${SIZE} cube. Regenerate with: npm run lut`,
  '',
  `LUT_3D_SIZE ${SIZE}`,
  'DOMAIN_MIN 0.0 0.0 0.0',
  'DOMAIN_MAX 1.0 1.0 1.0',
  '',
].join('\n');

const out = path.join(root, 'luts', 'slog3-sgamut3cine-to-rec709.cube');
await fs.mkdir(path.dirname(out), { recursive: true });
await fs.writeFile(out, `${header}${lines.join('\n')}\n`);

/* --- and saying what it did --------------------------------------------- */

const fixed = (n, places = 4) => n.toFixed(places).padStart(places + 4);

console.log('S-Gamut3.Cine to Rec.709, solved from the published primaries:');
for (const row of TO_709) console.log(`  [ ${row.map((v) => fixed(v)).join('  ')} ]`);
console.log(`  rows sum to ${TO_709.map((r) => fixed(r[0] + r[1] + r[2], 6)).join(' ')}, which is white staying white`);
console.log('');
console.log(`scene ceiling   ${SCENE_CEILING.toFixed(4)} times mid grey at code value 1.0`);
console.log(`exposure        ${EXPOSURE.toFixed(6)}, solved`);
console.log(`white scale     ${WHITE_SCALE.toFixed(6)}`);
console.log('');

// The four readings that say whether it is any good. They are printed rather
// than only tested because a number on the screen is what somebody regenerating
// this actually looks at, and test/lut.test.cjs asserts the same things.
const grey = convert([0.4107, 0.4107, 0.4107])[0];
const ceiling = convert([1, 1, 1])[0];
const floor = convert([0, 0, 0])[0];
const shadow = convert([0.188, 0.188, 0.188])[0];
console.log(`mid grey        code 0.4107 in, ${grey.toFixed(4)} out, against ${rec709Encode(0.18).toFixed(4)} for Rec.709`);
console.log(`full code       code 1.0000 in, ${ceiling.toFixed(4)} out, so the top of the range is only just reached`);
console.log(`black           code 0.0000 in, ${floor.toFixed(4)} out`);
console.log(`old clip point  code 0.1880 in, ${shadow.toFixed(4)} out, where the LUT this replaces gave 0.0000`);
console.log('');
console.log(`${path.relative(root, out)} written, ${lines.length} entries`);
