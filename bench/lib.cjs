'use strict';

/*
 * What the two cast benchmarks share: the colour arithmetic, the 1.0.4 sliders
 * turned into gains, and reading pictures with ffmpeg. Nothing here ships.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const plan = require('../src/plan.js');
const { stretchFrame } = require('../src/engine.cjs');

const srgbEncode = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const srgbDecode = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const to8 = (v) => Math.round(255 * srgbEncode(Math.min(1, Math.max(0, v))));
const luma = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Degrees between two colours, whatever their brightness. */
function angle(a, b) {
  const dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const n = Math.hypot(...a) * Math.hypot(...b);
  return (Math.acos(Math.min(1, Math.max(-1, dot / n))) * 180) / Math.PI;
}

/** A blackbody light as linear sRGB, green 1. Chromaticity spline of Kang et al. 2002. */
function blackbody(t) {
  const x = t <= 4000
    ? -0.2661239e9 / t ** 3 - 0.2343589e6 / t ** 2 + 0.8776956e3 / t + 0.17991
    : -3.0258469e9 / t ** 3 + 2.1070379e6 / t ** 2 + 0.2226347e3 / t + 0.24039;
  let y;
  if (t <= 2222) y = -1.1063814 * x ** 3 - 1.3481102 * x ** 2 + 2.18555832 * x - 0.20219683;
  else if (t <= 4000) y = -0.9549476 * x ** 3 - 1.37418593 * x ** 2 + 2.09137015 * x - 0.16748867;
  else y = 3.081758 * x ** 3 - 5.8733867 * x ** 2 + 3.75112997 * x - 0.37001483;
  const X = x / y;
  const Z = (1 - x - y) / y;
  const g = -0.9689 * X + 1.8758 + 0.0415 * Z;
  return [(3.2406 * X - 1.5372 - 0.4986 * Z) / g, 1, (0.0557 * X - 0.204 + 1.057 * Z) / g];
}

/*
 * The casts added to a balanced picture: lights along the blackbody locus, seen
 * by a camera balanced for 6500 K, and green and magenta ones off it. Each is
 * scaled to leave the brightness of a grey where it was.
 */
const CASTS = (() => {
  const day = blackbody(6500);
  const list = [2700, 3200, 4000, 5000, 5500, 7500, 10000]
    .map((t) => [`${t}K`, blackbody(t).map((v, i) => v / day[i])]);
  for (const [name, d] of [['green 0.1', 0.1], ['magenta 0.1', -0.1], ['green 0.2', 0.2], ['magenta 0.2', -0.2]]) {
    list.push([name, [Math.exp(-d), 1, Math.exp(-d)]]);
  }
  return list.map(([name, l]) => ({ name, light: l.map((v) => v / luma(...l)) }));
})();

/*
 * Slider positions as the gains they are worth on linear light. The mixer
 * multiplies encoded values (plan.js RESPONSE), and a gain g there is about
 * g^2.2 on linear light.
 */
function sliderGains(temperature, tint = 0, power = 2.2) {
  const t = temperature / 100;
  const gg = 1 - (tint / 100) * plan.RESPONSE.tint;
  return [
    ((1 + t * plan.RESPONSE.temperature) / gg) ** power,
    1,
    ((1 - t * plan.RESPONSE.temperature) / gg) ** power,
  ];
}

/*
 * The figures 1.0.4 read from ffmpeg's signalstats, computed from 8-bit RGB as
 * BT.709 video range: the extremes, the 10th and 90th percentiles of luma and
 * the average chroma.
 */
function videoStats(rgb) {
  const n = rgb.length / 3;
  const hist = new Uint32Array(256);
  let ys = 0;
  let us = 0;
  let vs = 0;
  let sats = 0;
  for (let i = 0; i < n; i += 1) {
    const r = rgb[i * 3] / 255;
    const g = rgb[i * 3 + 1] / 255;
    const b = rgb[i * 3 + 2] / 255;
    const y = luma(r, g, b);
    const code = Math.round(16 + 219 * y);
    const u = Math.round(128 + (224 * (b - y)) / 1.8556);
    const v = Math.round(128 + (224 * (r - y)) / 1.5748);
    hist[code] += 1;
    ys += code;
    us += u;
    vs += v;
    sats += Math.hypot(u - 128, v - 128);
  }
  const at = (share) => {
    let seen = 0;
    for (let c = 0; c < 256; c += 1) {
      seen += hist[c];
      if (seen > share * n) return c;
    }
    return 255;
  };
  return { ymin: at(0), ylow: at(0.1), yavg: ys / n, yhigh: at(0.9), ymax: at(0.999999), uavg: us / n, vavg: vs / n, satavg: sats / n };
}

/*
 * A frame as the engine hands it to the cast estimate: stretched by the levels
 * the automatic grade would fit to it.
 */
function asFitted(frame) {
  const stats = plan.combineMoments([videoStats(frame.rgb)]);
  return stretchFrame(frame, plan.fitLevels(stats));
}

/*
 * A fingerprint of everything that turns a picture into a bench figure: the
 * estimate, this file, and the levels stretch before it. Comments and blank
 * space do not count.
 */
function measuringHash() {
  const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$|[ \t]\/\/ .*$/gm, '').replace(/\s+/g, ' ');
  const parts = [
    fs.readFileSync(path.join(__dirname, '..', 'src', 'cast.js'), 'utf8'),
    fs.readFileSync(__filename, 'utf8'),
    ...[stretchFrame, plan.fitLevels, plan.combineMoments].map(String),
  ];
  return require('node:crypto').createHash('sha256').update(parts.map(code).join('\n')).digest('hex');
}

/*
 * The temperature slider of Just Color 1.0.4, kept here so it stays the
 * baseline after plan.js moves on. Copied from autoGrade at 66f0fc1: nothing
 * when the used range is under 0.15 or the moments disagree, otherwise the
 * warm or cool gains after the levels stretch ('fully'), or a flat multiple of
 * the chroma deviations ('gently').
 */
function temperature104(stats, strength = 'fully') {
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  if (stats.refuse) return 0;
  const lo = clamp((stats.ymin - 16) / 219 - 0.01, 0, 1);
  const hi = clamp((stats.ymax - 16) / 219 + 0.01, 0, 1);
  if (hi - lo < 0.15) return 0;
  if (strength === 'gently') {
    return Math.round(clamp((-(stats.vavg - 128) + (stats.uavg - 128)) * 1.1, -45, 45));
  }
  const y = (stats.yavg - 16) / 219;
  const u = (stats.uavg - 128) / 224;
  const v = (stats.vavg - 128) / 224;
  const floor = (x) => Math.max(0.005, x);
  const r = floor(y + 1.5748 * v);
  const g = floor(y - 0.1873 * u - 0.4681 * v);
  const b = floor(y + 1.8556 * u);
  const share = clamp((Math.max(r / b, b / r) - 1.2) / 0.2, 0, 1);
  if (share === 0) return 0;
  const stretched = lo > 0.02 || hi < 0.95;
  const after = (x) => (stretched ? Math.max(0.005, (x - lo) / Math.max(0.05, hi - lo)) : x);
  const rGain = clamp(after(g) / after(r), 0.7, 1.4);
  const bGain = clamp(after(g) / after(b), 0.7, 1.4);
  return Math.round(clamp((((rGain - bGain) / 2) * share / 0.22) * 100, -100, 100));
}

// ---------- pictures ----------

function findBinary(name) {
  const own = path.join(__dirname, '..', 'vendor', 'ffmpeg', `${name}-${process.platform}-${process.arch}${process.platform === 'win32' ? '.exe' : ''}`);
  return fs.existsSync(own) ? own : name;
}

/** One frame of a picture or a video, 256 wide, sRGB. null past the end. */
function readFrame(file, at = null, filters = []) {
  const args = ['-v', 'error', ...(at == null ? [] : ['-ss', String(at)]), '-i', file, '-frames:v', '1',
    '-vf', [...filters, 'scale=256:-2:flags=area', 'format=rgb24'].join(','), '-f', 'image2pipe', '-c:v', 'ppm', '-'];
  const out = execFileSync(findBinary('ffmpeg'), args, { maxBuffer: 64 << 20 });
  if (!out.length) return null;
  const head = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(out.subarray(0, 40).toString('latin1'));
  return { width: Number(head[1]), height: Number(head[2]), rgb: new Uint8Array(out.subarray(head[0].length)) };
}

/** 1.0.4's measurement of one moment of a file, with ffmpeg as it did it. */
function probeStats(file, at, filters = []) {
  const res = spawnSync(findBinary('ffmpeg'), ['-ss', String(at), '-i', file, '-vf', [...filters, 'signalstats', 'metadata=print'].join(','), '-frames:v', '4', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 64 << 20 });
  const out = {};
  for (const key of ['YMIN', 'YLOW', 'YAVG', 'YHIGH', 'YMAX', 'UAVG', 'VAVG', 'SATAVG']) {
    const all = [...String(res.stderr).matchAll(new RegExp(`lavfi\\.signalstats\\.${key}=([0-9.]+)`, 'g'))].map((m) => Number(m[1]));
    out[key.toLowerCase()] = all.length ? all.reduce((a, b) => a + b, 0) / all.length : null;
  }
  return out;
}

// ---------- figures ----------

const sorted = (v) => [...v].sort((a, b) => a - b);
const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
function median(v) {
  const s = sorted(v);
  return (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2;
}
/** Mean, median and the mean of the worst quarter. */
const summary = (v) => ({ mean: mean(v), median: median(v), worst: mean(sorted(v).slice(Math.floor(v.length * 0.75))) });

module.exports = {
  CASTS, angle, blackbody, findBinary, luma, mean, median, probeStats, readFrame,
  asFitted, measuringHash, sliderGains, srgbDecode, srgbEncode, summary, temperature104, to8, videoStats,
};
