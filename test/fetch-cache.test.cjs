'use strict';

/*
 * The ffmpeg fetch's download layer: retry with backoff, and the cache.
 *
 *   node test/fetch-cache.test.cjs
 *
 * Everything runs against a stub server on localhost. Nothing here ever
 * reaches a real mirror, and the waits are replaced by a recording fake so the
 * suite is quick and can say exactly how long it would have waited.
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const BODY = Buffer.from('pretend this is an ffmpeg build\n'.repeat(500));
const GOOD = sha(BODY);

// A server that answers from a script: each request takes the next entry,
// the last one repeating. An entry is [status, headers?, body?].
async function stub(script) {
  const hits = [];
  const server = http.createServer((req, res) => {
    const step = script[Math.min(hits.length, script.length - 1)];
    hits.push(req.url);
    const [status, headers = {}, body = BODY] = step;
    res.writeHead(status, headers);
    res.end(status === 200 ? body : 'no');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}/ffmpeg.zip`, hits, close: () => server.close() };
}

function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fetch-cache-test-'));
  const waits = [];
  return {
    dir,
    dest: path.join(dir, 'out', 'f.zip'),
    cache: path.join(dir, 'cache'),
    waits,
    opts: (more = {}) => ({ cacheDir: '', sleep: async (ms) => { waits.push(ms); }, log: () => {}, ...more }),
    done: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

let mod;
const load = async () => (mod ||= await import('../scripts/kit/fetch-cache.mjs'));

test('a 429 is retried and then succeeds, with growing waits', async () => {
  const { download } = await load();
  const s = await stub([[429], [429], [503], [200]]);
  const sb = sandbox();
  try {
    const r = await download(s.url, sb.dest, sb.opts({ sha256: GOOD }));
    assert.equal(r.fromCache, false);
    assert.equal(s.hits.length, 4);
    assert.deepEqual(fs.readFileSync(sb.dest), BODY);
    assert.deepEqual(sb.waits, [2000, 4000, 8000]);
  } finally { s.close(); sb.done(); }
});

test('Retry-After is honoured, in seconds and as a date', async () => {
  const { download, retryAfterMs } = await load();
  const inTen = new Date(Date.now() + 10_000).toUTCString();
  const s = await stub([[429, { 'Retry-After': '7' }], [429, { 'Retry-After': inTen }], [200]]);
  const sb = sandbox();
  try {
    await download(s.url, sb.dest, sb.opts());
    assert.equal(sb.waits[0], 7000);
    assert.ok(sb.waits[1] > 7000 && sb.waits[1] <= 10_000, `date wait was ${sb.waits[1]}`);
    assert.equal(retryAfterMs('nonsense'), null);
    assert.equal(retryAfterMs(undefined), null);
  } finally { s.close(); sb.done(); }
});

test('it gives up after five retries and names the URL and the last status', async () => {
  const { download } = await load();
  const s = await stub([[429]]);
  const sb = sandbox();
  try {
    await assert.rejects(download(s.url, sb.dest, sb.opts()), (err) => {
      assert.ok(err.message.includes(s.url), err.message);
      assert.ok(err.message.includes('status 429'), err.message);
      assert.ok(err.message.includes('6 attempts'), err.message);
      return true;
    });
    assert.equal(s.hits.length, 6);
    assert.equal(sb.waits.length, 5);
    assert.ok(!fs.existsSync(sb.dest));
  } finally { s.close(); sb.done(); }
});

test('a network error is retried', async () => {
  const { download } = await load();
  const dead = http.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => dead.on('listening', r));
  const port = dead.address().port;
  await new Promise((r) => dead.close(r));
  const sb = sandbox();
  try {
    await assert.rejects(download(`http://127.0.0.1:${port}/x`, sb.dest, sb.opts({ retries: 2 })), /gave up after 3 attempts; last error/);
    assert.equal(sb.waits.length, 2);
  } finally { sb.done(); }
});

test('a 404 is not retried', async () => {
  const { download } = await load();
  const s = await stub([[404]]);
  const sb = sandbox();
  try {
    await assert.rejects(download(s.url, sb.dest, sb.opts()), /HTTP 404/);
    assert.equal(s.hits.length, 1);
    assert.equal(sb.waits.length, 0);
  } finally { s.close(); sb.done(); }
});

test('a checksum mismatch is a hard fail and is never retried', async () => {
  const { download, ChecksumError } = await load();
  const s = await stub([[200]]);
  const sb = sandbox();
  try {
    await assert.rejects(download(s.url, sb.dest, sb.opts({ sha256: sha('something else') })), (err) => {
      assert.ok(err instanceof ChecksumError);
      assert.ok(err.message.includes(s.url));
      return true;
    });
    assert.equal(s.hits.length, 1);
    assert.equal(sb.waits.length, 0);
    assert.ok(!fs.existsSync(sb.dest));
  } finally { s.close(); sb.done(); }
});

test('a cache hit skips the network', async () => {
  const { download } = await load();
  const s = await stub([[200]]);
  const sb = sandbox();
  try {
    const first = await download(s.url, sb.dest, sb.opts({ cacheDir: sb.cache, sha256: GOOD }));
    assert.equal(first.fromCache, false);
    fs.rmSync(sb.dest);
    const second = await download(s.url, sb.dest, sb.opts({ cacheDir: sb.cache, sha256: GOOD }));
    assert.equal(second.fromCache, true);
    assert.equal(s.hits.length, 1);
    assert.deepEqual(fs.readFileSync(sb.dest), BODY);
    assert.deepEqual(fs.readdirSync(sb.cache).filter((f) => f.includes('.tmp-')), []);
  } finally { s.close(); sb.done(); }
});

test('a cache hit works with no expected hash, using the one recorded when it was stored', async () => {
  const { download } = await load();
  const s = await stub([[200]]);
  const sb = sandbox();
  try {
    await download(s.url, sb.dest, sb.opts({ cacheDir: sb.cache }));
    const again = await download(s.url, sb.dest, sb.opts({ cacheDir: sb.cache }));
    assert.equal(again.fromCache, true);
    assert.equal(again.sha256, GOOD);
    assert.equal(s.hits.length, 1);
  } finally { s.close(); sb.done(); }
});

test('a corrupted cache entry is thrown away and fetched again', async () => {
  const { download } = await load();
  const s = await stub([[200]]);
  const sb = sandbox();
  try {
    await download(s.url, sb.dest, sb.opts({ cacheDir: sb.cache, sha256: GOOD }));
    const bin = fs.readdirSync(sb.cache).find((f) => f.endsWith('.bin'));
    fs.writeFileSync(path.join(sb.cache, bin), 'truncated');
    const r = await download(s.url, sb.dest, sb.opts({ cacheDir: sb.cache, sha256: GOOD }));
    assert.equal(r.fromCache, false);
    assert.equal(s.hits.length, 2);
    assert.deepEqual(fs.readFileSync(sb.dest), BODY);
    assert.deepEqual(fs.readFileSync(path.join(sb.cache, bin)), BODY);
  } finally { s.close(); sb.done(); }
});

test('an unpinned entry whose bytes no longer match its recorded hash is refetched', async () => {
  const { download } = await load();
  const s = await stub([[200]]);
  const sb = sandbox();
  try {
    await download(s.url, sb.dest, sb.opts({ cacheDir: sb.cache }));
    const bin = fs.readdirSync(sb.cache).find((f) => f.endsWith('.bin'));
    fs.writeFileSync(path.join(sb.cache, bin), 'edited');
    const r = await download(s.url, sb.dest, sb.opts({ cacheDir: sb.cache }));
    assert.equal(r.fromCache, false);
    assert.equal(s.hits.length, 2);
  } finally { s.close(); sb.done(); }
});

test('an entry with no recorded hash (a run that died mid-write) is not trusted', async () => {
  const { download } = await load();
  const s = await stub([[200]]);
  const sb = sandbox();
  try {
    await download(s.url, sb.dest, sb.opts({ cacheDir: sb.cache }));
    for (const f of fs.readdirSync(sb.cache)) if (f.endsWith('.sha256')) fs.rmSync(path.join(sb.cache, f));
    const r = await download(s.url, sb.dest, sb.opts({ cacheDir: sb.cache }));
    assert.equal(r.fromCache, false);
    assert.equal(s.hits.length, 2);
  } finally { s.close(); sb.done(); }
});

test('a download that fails its checksum is never written to the cache', async () => {
  const { download } = await load();
  const s = await stub([[200]]);
  const sb = sandbox();
  try {
    await assert.rejects(download(s.url, sb.dest, sb.opts({ cacheDir: sb.cache, sha256: sha('nope') })));
    assert.deepEqual(fs.existsSync(sb.cache) ? fs.readdirSync(sb.cache) : [], []);
  } finally { s.close(); sb.done(); }
});

test('forget drops an entry so the next run goes back to the network', async () => {
  const { download, forget } = await load();
  const s = await stub([[200]]);
  const sb = sandbox();
  try {
    await download(s.url, sb.dest, sb.opts({ cacheDir: sb.cache }));
    forget(s.url, sb.opts({ cacheDir: sb.cache }));
    const r = await download(s.url, sb.dest, sb.opts({ cacheDir: sb.cache }));
    assert.equal(r.fromCache, false);
    assert.equal(s.hits.length, 2);
  } finally { s.close(); sb.done(); }
});

test('with FFMPEG_CACHE_DIR unset there is no cache, and with it set there is', async () => {
  const { download } = await load();
  const s = await stub([[200]]);
  const sb = sandbox();
  const before = process.env.FFMPEG_CACHE_DIR;
  try {
    delete process.env.FFMPEG_CACHE_DIR;
    await download(s.url, sb.dest, { sleep: async () => {}, log: () => {} });
    await download(s.url, sb.dest, { sleep: async () => {}, log: () => {} });
    assert.equal(s.hits.length, 2);
    process.env.FFMPEG_CACHE_DIR = sb.cache;
    await download(s.url, sb.dest, { sleep: async () => {}, log: () => {} });
    const r = await download(s.url, sb.dest, { sleep: async () => {}, log: () => {} });
    assert.equal(r.fromCache, true);
    assert.equal(s.hits.length, 3);
  } finally {
    if (before === undefined) delete process.env.FFMPEG_CACHE_DIR; else process.env.FFMPEG_CACHE_DIR = before;
    s.close(); sb.done();
  }
});

test('fetchText retries a 429 and is never cached', async () => {
  const { fetchText } = await load();
  const s = await stub([[429, { 'Retry-After': '1' }], [200, {}, '{"version":"1"}']]);
  const sb = sandbox();
  try {
    assert.equal(await fetchText(s.url, sb.opts({ cacheDir: sb.cache })), '{"version":"1"}');
    assert.deepEqual(sb.waits, [1000]);
    assert.ok(!fs.existsSync(sb.cache));
  } finally { s.close(); sb.done(); }
});

test('a fresh unpinned entry is a cache hit', async () => {
  const { download } = await load();
  const s = await stub([[200]]);
  const sb = sandbox();
  let t = 1_000_000;
  try {
    await download(s.url, sb.dest, sb.opts({ cacheDir: sb.cache, now: () => t }));
    t += 23 * 3_600_000;
    const r = await download(s.url, sb.dest, sb.opts({ cacheDir: sb.cache, now: () => t }));
    assert.equal(r.fromCache, true);
    assert.equal(s.hits.length, 1);
  } finally { s.close(); sb.done(); }
});

test('an expired unpinned entry is fetched again, and the new copy is stamped', async () => {
  const { download } = await load();
  const s = await stub([[200]]);
  const sb = sandbox();
  let t = 1_000_000;
  try {
    await download(s.url, sb.dest, sb.opts({ cacheDir: sb.cache, now: () => t }));
    t += 25 * 3_600_000;
    const r = await download(s.url, sb.dest, sb.opts({ cacheDir: sb.cache, now: () => t }));
    assert.equal(r.fromCache, false);
    assert.equal(s.hits.length, 2);
    const again = await download(s.url, sb.dest, sb.opts({ cacheDir: sb.cache, now: () => t + 1000 }));
    assert.equal(again.fromCache, true);
    assert.equal(s.hits.length, 2);
  } finally { s.close(); sb.done(); }
});

test('the maximum age comes from FFMPEG_CACHE_MAX_AGE_HOURS', async () => {
  const { download } = await load();
  const s = await stub([[200]]);
  const sb = sandbox();
  const before = process.env.FFMPEG_CACHE_MAX_AGE_HOURS;
  let t = 1_000_000;
  try {
    process.env.FFMPEG_CACHE_MAX_AGE_HOURS = '2';
    await download(s.url, sb.dest, sb.opts({ cacheDir: sb.cache, now: () => t }));
    t += 3 * 3_600_000;
    const r = await download(s.url, sb.dest, sb.opts({ cacheDir: sb.cache, now: () => t }));
    assert.equal(r.fromCache, false);
    assert.equal(s.hits.length, 2);
  } finally {
    if (before === undefined) delete process.env.FFMPEG_CACHE_MAX_AGE_HOURS; else process.env.FFMPEG_CACHE_MAX_AGE_HOURS = before;
    s.close(); sb.done();
  }
});

test('an expired entry whose refetch fails is used, with a warning', async () => {
  const { download } = await load();
  const s = await stub([[200], [429]]);
  const sb = sandbox();
  const logs = [];
  let t = 1_000_000;
  try {
    await download(s.url, sb.dest, sb.opts({ cacheDir: sb.cache, now: () => t }));
    fs.rmSync(sb.dest);
    t += 48 * 3_600_000;
    const r = await download(s.url, sb.dest, sb.opts({ cacheDir: sb.cache, now: () => t, retries: 1, log: (m) => logs.push(m) }));
    assert.equal(r.fromCache, true);
    assert.equal(r.stale, true);
    assert.equal(r.sha256, GOOD);
    assert.deepEqual(fs.readFileSync(sb.dest), BODY);
    assert.ok(logs.some((m) => m.includes('WARNING') && m.includes(s.url)), logs.join('\n'));
  } finally { s.close(); sb.done(); }
});

test('a pinned entry never expires', async () => {
  const { download } = await load();
  const s = await stub([[200]]);
  const sb = sandbox();
  let t = 1_000_000;
  try {
    await download(s.url, sb.dest, sb.opts({ cacheDir: sb.cache, sha256: GOOD, now: () => t }));
    t += 1000 * 3_600_000;
    const r = await download(s.url, sb.dest, sb.opts({ cacheDir: sb.cache, sha256: GOOD, now: () => t }));
    assert.equal(r.fromCache, true);
    assert.equal(s.hits.length, 1);
  } finally { s.close(); sb.done(); }
});
