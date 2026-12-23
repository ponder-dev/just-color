'use strict';

/*
 * The pictures the benchmark runs on. None is in this repository: they are
 * downloaded into ~/.cache/justcolor-bench (or JUSTCOLOR_BENCH_CACHE) by
 * whoever runs the benchmark.
 *
 * Gehler-Shi: 568 pictures with a colour checker (Gehler et al. 2008, linear
 * reprocessing by Shi and Funt), in the 384x256 copy that ships with
 * google/ffcc, where the chart is already masked out. No licence is stated for
 * the pictures, so they are fetched for measuring and never passed on.
 * Ground truth: the recommended set of Hemrit, Finlayson and Funt 2018, from a
 * public copy, pinned by its hash. Also without a stated licence.
 *
 * Do no harm: CC0 and public domain photographs from Wikimedia Commons, listed
 * one by one in harm-set.json.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');

const CACHE = process.env.JUSTCOLOR_BENCH_CACHE || path.join(os.homedir(), '.cache', 'justcolor-bench');
const FFCC = 'https://raw.githubusercontent.com/google/ffcc/2fa9e1316954dbd3913630b7d597927941b4dd32/data/shi_gehler/preprocessed/GehlerShi/';
const TRUTH = {
  url: 'https://raw.githubusercontent.com/a2108870/Gehle_Shi_S_name/b39cb366f106636f2d867330b45fea4fc5a26b8d/utils/REC_groundtruth.mat',
  sha256: 'a3bfc9b24ae43d4da9ee56eea4d01e05ed1df2aaaf10e79d6f78e445e62da19e',
};
const COUNT = 568;

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

async function cached(url, name, check) {
  const file = path.join(CACHE, name);
  if (fs.existsSync(file)) return file;
  for (let attempt = 1; ; attempt += 1) {
    const res = await fetch(url, { headers: { 'User-Agent': 'cast-bench/1.0' } });
    if (res.ok) {
      const data = Buffer.from(await res.arrayBuffer());
      if (check && sha256(data) !== check) throw new Error(`${url} is not the file this benchmark was made with`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(`${file}.part`, data);
      fs.renameSync(`${file}.part`, file);
      return file;
    }
    if (attempt >= 5) throw new Error(`${res.status} from ${url}`);
    await new Promise((r) => setTimeout(r, attempt * 10000));
  }
}

async function inTurns(items, width, job) {
  let next = 0;
  await Promise.all(Array.from({ length: width }, async () => {
    while (next < items.length) await job(items[next++]);
  }));
}

/** The N x 3 matrix of doubles in a MATLAB 5 file holding just that. */
function readMat(file) {
  const elements = (b) => {
    const out = [];
    for (let o = 0; o + 8 <= b.length;) {
      let type = b.readUInt32LE(o);
      let size = b.readUInt32LE(o + 4);
      const small = type >>> 16;
      if (small) { size = small; type &= 0xffff; }
      const start = small ? o + 4 : o + 8;
      out.push({ type, data: b.subarray(start, start + size) });
      o += small ? 8 : 8 + (type === 15 ? size : Math.ceil(size / 8) * 8);
    }
    return out;
  };
  let first = elements(fs.readFileSync(file).subarray(128))[0];
  if (first.type === 15) [first] = elements(zlib.inflateSync(first.data));
  const [, dims, , values] = elements(first.data);
  const rows = dims.data.readInt32LE(0);
  return Array.from({ length: rows }, (_, i) => [0, 1, 2].map((c) => values.data.readDoubleLE((i + c * rows) * 8)));
}

const stem = (i) => String(i + 1).padStart(6, '0');

async function fetchGehlerShi(limit = COUNT) {
  const truth = readMat(await cached(TRUTH.url, 'gehler-shi/truth.mat', TRUTH.sha256));
  const count = Math.min(limit, COUNT);
  const wanted = [];
  for (let i = 0; i < count; i += 1) {
    for (const end of ['.png', '_ccm.txt', '_camera.txt']) wanted.push(stem(i) + end);
  }
  await inTurns(wanted, 12, (name) => cached(FFCC + name, `gehler-shi/${name}`));
  return truth.slice(0, count).map((light, i) => {
    const base = path.join(CACHE, 'gehler-shi', stem(i));
    return {
      file: `${base}.png`,
      light,
      camera: fs.readFileSync(`${base}_camera.txt`, 'utf8').trim(),
      ccm: fs.readFileSync(`${base}_ccm.txt`, 'utf8').trim().split(/\s+/).map(Number),
    };
  });
}

/** A 16-bit RGB PNG, not interlaced, as the ffcc copy is. */
function readPng16(file) {
  const buf = fs.readFileSync(file);
  const idat = [];
  let width = 0;
  let height = 0;
  for (let o = 8; o < buf.length;) {
    const size = buf.readUInt32BE(o);
    const kind = buf.toString('latin1', o + 4, o + 8);
    const data = buf.subarray(o + 8, o + 8 + size);
    if (kind === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      if (data[8] !== 16 || data[9] !== 2 || data[12] !== 0) throw new Error(`${file}: not a plain 16-bit RGB PNG`);
    }
    if (kind === 'IDAT') idat.push(data);
    o += size + 12;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * 6;
  const bytes = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    for (let x = 0; x < stride; x += 1) {
      const left = x >= 6 ? bytes[y * stride + x - 6] : 0;
      const up = y ? bytes[(y - 1) * stride + x] : 0;
      const corner = y && x >= 6 ? bytes[(y - 1) * stride + x - 6] : 0;
      let guess = 0;
      if (filter === 1) guess = left;
      else if (filter === 2) guess = up;
      else if (filter === 3) guess = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - corner;
        const a = Math.abs(p - left);
        const b = Math.abs(p - up);
        const c = Math.abs(p - corner);
        guess = a <= b && a <= c ? left : (b <= c ? up : corner);
      }
      bytes[y * stride + x] = (raw[y * (stride + 1) + 1 + x] + guess) & 255;
    }
  }
  const pixels = new Uint16Array(width * height * 3);
  for (let i = 0; i < pixels.length; i += 1) pixels[i] = bytes.readUInt16BE(i * 2);
  return { width, height, pixels };
}

async function fetchHarmSet() {
  const list = JSON.parse(fs.readFileSync(path.join(__dirname, 'harm-set.json'), 'utf8'));
  const out = [];
  for (const item of list) {
    out.push({ ...item, path: await cached(item.url, `harm/${item.name}.jpg`, item.sha256) });
  }
  return out;
}

module.exports = { CACHE, fetchGehlerShi, fetchHarmSet, readPng16 };
