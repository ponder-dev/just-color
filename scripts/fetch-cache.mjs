/*
 * Downloads for the fetch scripts: retry with backoff, and an optional cache.
 *
 * This file is the same in every tool that fetches ffmpeg. Each tool is its
 * own repo, so it is copied, not shared: change one, change them all.
 *
 * Retry. The mirrors are small third parties. They answer 429 (rate limited)
 * or 5xx now and then, or drop a connection. Those, and a network error, are
 * retried up to five times with a growing wait, and a Retry-After header is
 * honoured. Anything else (a 404, say) fails at once. A checksum mismatch is
 * never retried: the bytes arrived, they are the wrong bytes, and asking again
 * for the same URL is not going to make them right.
 *
 * Cache. When FFMPEG_CACHE_DIR is set, a download is stored there under a name
 * made from its URL (and its expected sha256, when the caller has one), and a
 * later run copies it from there instead of asking the mirror again. Every
 * hit is hashed again before it is used, against the caller's sha256 when
 * there is one and against the hash recorded when it was stored when there is
 * not, so a truncated or edited entry is thrown away and fetched afresh. An
 * entry is written to a temporary name and renamed into place, so a run that
 * dies half way never leaves a half file that looks whole. Where the variable
 * is unset (GitHub's own runners) there is no cache and nothing else changes.
 *
 * Expiry. A pinned entry (the caller gave a sha256) can never go stale: the
 * hash is the name. An unpinned one is cached by URL alone, so a fixed
 * "latest" URL would be served for ever while the mirror moves on. It is
 * therefore stamped with the time it was stored (a .stored file beside the
 * hash) and, once older than FFMPEG_CACHE_MAX_AGE_HOURS (default 24), is
 * fetched again. If that fetch fails (a 429, no network) the stale copy is
 * used with a plain warning rather than failing the build. An entry with no
 * stamp counts as expired.
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

export const MAX_RETRIES = 5;
export const DEFAULT_MAX_AGE_HOURS = 24;
const BASE_DELAY_MS = 2000;
const MAX_DELAY_MS = 5 * 60 * 1000;

export class ChecksumError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ChecksumError';
  }
}

const sleepReal = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hex = (s) => createHash('sha256').update(s).digest('hex');

export function hashFile(file) {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    fs.createReadStream(file).on('error', reject).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex')));
  });
}

// Retry-After is seconds or an HTTP date. Returns milliseconds, or null.
export function retryAfterMs(value, now = Date.now()) {
  if (value == null || value === '') return null;
  const secs = Number(value);
  if (Number.isFinite(secs) && secs >= 0) return secs * 1000;
  const when = Date.parse(value);
  return Number.isNaN(when) ? null : Math.max(0, when - now);
}

class Retryable extends Error {
  constructor(message, status, waitMs) {
    super(message);
    this.status = status;
    this.waitMs = waitMs;
  }
}

function maxAgeHours(given) {
  const v = given ?? process.env.FFMPEG_CACHE_MAX_AGE_HOURS;
  if (v == null || v === '') return DEFAULT_MAX_AGE_HOURS;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_MAX_AGE_HOURS;
}

function normalise(opts = {}) {
  return {
    retries: opts.retries ?? MAX_RETRIES,
    baseDelayMs: opts.baseDelayMs ?? BASE_DELAY_MS,
    maxDelayMs: opts.maxDelayMs ?? MAX_DELAY_MS,
    timeoutMs: opts.timeoutMs ?? 900_000,
    sleep: opts.sleep ?? sleepReal,
    log: opts.log ?? ((m) => console.log(m)),
    cacheDir: opts.cacheDir !== undefined ? opts.cacheDir : process.env.FFMPEG_CACHE_DIR || '',
    maxAgeHours: maxAgeHours(opts.maxAgeHours),
    now: opts.now ?? (() => Date.now()),
    sha256: opts.sha256 ? String(opts.sha256).toLowerCase() : '',
  };
}

// Runs attempt() until it succeeds or the retries are used up. attempt throws
// Retryable for the failures worth another go; anything else escapes at once.
async function withRetry(url, o, attempt) {
  let last;
  for (let n = 0; n <= o.retries; n++) {
    try {
      return await attempt();
    } catch (err) {
      if (!(err instanceof Retryable)) throw err;
      last = err;
      if (n === o.retries) break;
      const grown = Math.min(o.baseDelayMs * 2 ** n, o.maxDelayMs);
      const wait = err.waitMs != null ? Math.min(err.waitMs, o.maxDelayMs) : grown;
      o.log(`  ${err.message} from ${url}, trying again in ${(wait / 1000).toFixed(1)}s (retry ${n + 1} of ${o.retries})`);
      await o.sleep(wait);
    }
  }
  throw new Error(
    `Could not fetch ${url}\n  gave up after ${o.retries + 1} attempts; last ${last.status ? `status ${last.status}` : `error: ${last.message}`}`
  );
}

async function request(url, o) {
  let res;
  try {
    res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(o.timeoutMs) });
  } catch (err) {
    throw new Retryable(`network error (${err.cause?.code || err.message})`, 0, null);
  }
  if (res.status === 429 || res.status === 408 || res.status >= 500) {
    const wait = retryAfterMs(res.headers.get('retry-after'));
    await res.body?.cancel().catch(() => {});
    throw new Retryable(`HTTP ${res.status}`, res.status, wait);
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`Could not fetch ${url}\n  HTTP ${res.status} ${res.statusText}`.trimEnd());
  }
  return res;
}

// A small text answer (a JSON pointer to the current build). Never cached:
// its whole job is to be current.
export async function fetchText(url, opts) {
  const o = normalise(opts);
  return withRetry(url, o, async () => {
    const res = await request(url, o);
    try {
      return await res.text();
    } catch (err) {
      throw new Retryable(`network error (${err.cause?.code || err.message})`, 0, null);
    }
  });
}

async function fetchToFile(url, dest, o) {
  const part = `${dest}.part-${process.pid}`;
  try {
    return await withRetry(url, o, async () => {
      const res = await request(url, o);
      const h = createHash('sha256');
      try {
        await pipeline(
          Readable.fromWeb(res.body),
          async function* (src) {
            for await (const chunk of src) {
              h.update(chunk);
              yield chunk;
            }
          },
          fs.createWriteStream(part)
        );
      } catch (err) {
        throw new Retryable(`network error (${err.cause?.code || err.message})`, 0, null);
      }
      return h.digest('hex');
    }).then((got) => {
      fs.renameSync(part, dest);
      return got;
    });
  } finally {
    fs.rmSync(part, { force: true });
  }
}

function entryPaths(cacheDir, url, sha256) {
  const key = `${hex(url)}-${sha256 ? sha256.slice(0, 16) : 'unpinned'}`;
  return { bin: path.join(cacheDir, `${key}.bin`), sum: path.join(cacheDir, `${key}.sha256`), stamp: path.join(cacheDir, `${key}.stored`) };
}

export function forget(url, opts) {
  const o = normalise(opts);
  if (!o.cacheDir) return;
  const e = entryPaths(o.cacheDir, url, o.sha256);
  fs.rmSync(e.bin, { force: true });
  fs.rmSync(e.sum, { force: true });
  fs.rmSync(e.stamp, { force: true });
}

function isExpired(entry, o) {
  if (o.sha256) return false;
  let stored = NaN;
  try {
    stored = Number(fs.readFileSync(entry.stamp, 'utf8').trim());
  } catch {
    return true;
  }
  if (!Number.isFinite(stored)) return true;
  return o.now() - stored >= o.maxAgeHours * 3_600_000;
}

// Puts the file at url into dest. Resolves { sha256, fromCache }.
// opts.sha256, when given, is what the bytes must hash to; a mismatch throws a
// ChecksumError and is not retried.
export async function download(url, dest, opts) {
  const o = normalise(opts);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const entry = o.cacheDir ? entryPaths(o.cacheDir, url, o.sha256) : null;

  let stale = null;
  if (entry && fs.existsSync(entry.bin)) {
    let ok = false;
    let got = '';
    try {
      got = await hashFile(entry.bin);
      const recorded = fs.existsSync(entry.sum) ? fs.readFileSync(entry.sum, 'utf8').trim() : '';
      ok = (o.sha256 ? got === o.sha256 : true) && got === recorded;
    } catch {
      ok = false;
    }
    if (ok && isExpired(entry, o)) {
      o.log(`  cache entry for ${url} is older than ${o.maxAgeHours} hours, fetching it again`);
      stale = { got };
    } else if (ok) {
      fs.copyFileSync(entry.bin, dest);
      o.log(`  cache hit for ${url}`);
      return { sha256: got, fromCache: true };
    }
    if (!stale) {
      o.log(`  cache entry for ${url} failed its checksum, fetching it again`);
      forget(url, o);
    }
  }

  let got;
  try {
    got = await fetchToFile(url, dest, o);
  } catch (err) {
    if (!stale) throw err;
    o.log(`  WARNING: could not refresh ${url} (${err.message.split('\n').pop().trim()}); using the cached copy, which is older than ${o.maxAgeHours} hours`);
    fs.copyFileSync(entry.bin, dest);
    return { sha256: stale.got, fromCache: true, stale: true };
  }
  if (o.sha256 && got !== o.sha256) {
    fs.rmSync(dest, { force: true });
    throw new ChecksumError(`Checksum mismatch for ${url}\n  expected ${o.sha256}\n  got      ${got}`);
  }

  if (entry) {
    try {
      fs.mkdirSync(o.cacheDir, { recursive: true });
      const tmp = `${entry.bin}.tmp-${process.pid}`;
      fs.copyFileSync(dest, tmp);
      fs.renameSync(tmp, entry.bin);
      const tmpSum = `${entry.sum}.tmp-${process.pid}`;
      fs.writeFileSync(tmpSum, got + '\n');
      fs.renameSync(tmpSum, entry.sum);
      const tmpStamp = `${entry.stamp}.tmp-${process.pid}`;
      fs.writeFileSync(tmpStamp, `${o.now()}\n`);
      fs.renameSync(tmpStamp, entry.stamp);
    } catch (err) {
      // A cache that cannot be written is a missed saving, not a failed build.
      o.log(`  could not write the cache (${err.message}), carrying on`);
    }
  }
  return { sha256: got, fromCache: false };
}
