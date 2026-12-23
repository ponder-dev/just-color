#!/usr/bin/env node
'use strict';

/*
 * What the new cast estimate and 1.0.4 would each do to real footage.
 *
 *   node bench/real-report.cjs <folder> [--lut file.cube] [--md]
 *
 * Every video and picture under the folder is sampled as the engine samples it
 * (five moments, or three under two seconds), and the two sets of temperature
 * and tint sliders are printed side by side. A report to read, with no pass
 * or fail: nobody knows what the light in real footage was.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const lib = require('./lib.cjs');
const cast = require('../src/cast.js');
const plan = require('../src/plan.js');
const engine = require('../src/engine.cjs');

const VIDEO = /\.(mp4|mov|m4v|mkv|webm|avi|mts|m2ts|mpg|mpeg|wmv|3gp)$/i;
const PICTURE = /\.(jpe?g|png|tiff?|webp|bmp)$/i;

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const file = path.join(dir, e.name);
    if (e.name.startsWith('.')) return [];
    if (e.isDirectory()) return walk(file);
    return VIDEO.test(e.name) || PICTURE.test(e.name) ? [file] : [];
  }).sort();
}

function spots(file) {
  if (PICTURE.test(file)) return [null];
  const d = Number(execFileSync(lib.findBinary('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim()) || 0;
  if (!(d > 0)) return [0, 1, 2, 4, 8];
  return (d < 2 ? [0.2, 0.5, 0.8] : [0.1, 0.3, 0.5, 0.7, 0.9]).map((f) => d * f);
}

function report(file, filters) {
  const at = spots(file);
  const frames = [];
  const moments = [];
  for (const t of at) {
    let frame = null;
    try { frame = lib.readFrame(file, t, filters); } catch { /* past the end */ }
    if (!frame) continue;
    frames.push(frame);
    moments.push(lib.probeStats(file, t == null ? 0 : t, filters));
  }
  if (!frames.length) throw new Error('no frame could be read');
  const stats = plan.combineMoments(moments, { knownLength: at[0] !== 0 });
  // Read after the levels stretch, as the app does it.
  const levels = plan.fitLevels(stats);
  const got = cast.estimateCast(frames.map((f) => engine.stretchFrame(f, levels)));
  const fully = cast.toSliders(got.gains);
  // 'gently' is half the weight: half of each log gain, the knee aside.
  const gently = cast.toSliders(got.gains.map(Math.sqrt));
  return [
    Math.round(fully.temperature), Math.round(fully.tint), lib.temperature104(stats, 'fully'),
    Math.round(gently.temperature), Math.round(gently.tint), lib.temperature104(stats, 'gently'),
    got.w.toFixed(2), got.sigma.toFixed(2), got.cct == null ? '-' : Math.round(got.cct / 100) * 100,
  ];
}

function main() {
  const folder = process.argv[2];
  if (!folder || folder.startsWith('--')) {
    console.error('usage: node bench/real-report.cjs <folder> [--lut file.cube]');
    process.exitCode = 2;
    return;
  }
  const i = process.argv.indexOf('--lut');
  const filters = i > 0 ? [`lut3d=file=${engine.escapeFilterValue(process.argv[i + 1])}`] : [];
  const head = ['file', 'new temp', 'new tint', '1.0.4 temp', 'new gently temp', 'new gently tint', '1.0.4 gently temp', 'w', 'sigma', 'light K'];
  console.log(`| ${head.join(' | ')} |`);
  console.log(`|${head.map(() => '---').join('|')}|`);
  for (const file of walk(folder)) {
    const name = path.relative(folder, file).replace(/\|/g, '/');
    try {
      console.log(`| ${name} | ${report(file, filters).join(' | ')} |`);
    } catch (err) {
      console.log(`| ${name} | ${String(err.message).split('\n')[0]} |`);
    }
  }
}

main();
