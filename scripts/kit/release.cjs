/* PonderDev kit 1.5.0, built from kit/src. Do not edit: run bin/kit-sync. */
'use strict';
/*
 * How a tool's release travels, from the build machines to the public. The
 * kit's one copy; bin/kit-sync puts it in each tool as scripts/kit/release.cjs
 * and release.yml calls it. Nothing goes through Actions artifact storage,
 * which has a cap that blocks releases.
 *
 *   node scripts/kit/release.cjs draft
 *       First job, tag runs only. Makes the DRAFT release for the tag, or
 *       reuses the draft an earlier attempt left. A tag whose release is
 *       already published is passed over, its files kept as they are
 *       (replacing a published file resets its download count), so "Re-run
 *       all jobs" after only npm failed goes on to npm. The title and "What changed" come from the signed tag's
 *       own message (first line the title, the rest the changes); the download
 *       text from .github/release-notes.md. Nothing is written by hand later.
 *
 *   node scripts/kit/release.cjs hand-over <platform> <glob>...
 *       Each build job. Lists what this platform built (a glob that matches
 *       nothing is skipped), refuses none at all and refuses a name carrying
 *       the version (it breaks every download link). On a tag run it uploads
 *       the files straight onto the draft, replacing only the draft's own
 *       files of the same name, so a rerun is safe.
 *
 *   node scripts/kit/release.cjs publish
 *       Last job. Checks the draft holds every file it must, uploaded and with
 *       a size: every file the previous published release had (the site links
 *       to those names), and at least the installers each platform always
 *       makes. Then publishes it. Anything missing and the draft stays a draft.
 *
 *   node scripts/kit/release.cjs npm-ready
 *       Before npm publish. Prints "publish", "dry-run" (not the tool's own
 *       public repo, so a mirror or a throwaway repo never publishes) or
 *       "already" (this version is on npm: a rerun has nothing to do).
 *
 * Only a tag PUSH releases. "Run workflow" builds and checks, even with a tag
 * picked as its ref: no draft, nothing handed over, nothing published, npm a
 * dry run. A tag must name package.json's version (v1.2.3, or v1.2.3-<word>
 * for a rehearsal), so a tag pushed before the bump never publishes the old
 * build under the new name. A release is made "latest" only when no higher
 * version is already out.
 *
 * Every step can be run again after a failure without harm: the draft is
 * reused, uploads replace, publish checks before it acts, npm skips a version
 * it already has.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = process.cwd();
let pkgRead = null;
const pkgOf = () => pkgRead || (pkgRead = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')));
const REPO = process.env.GITHUB_REPOSITORY || '';
const REF = process.env.GITHUB_REF || '';
// "Run workflow" on a tag is a build, never a release: only a push releases.
const EVENT = process.env.GITHUB_EVENT_NAME || 'push';
const TAG = EVENT === 'push' && REF.startsWith('refs/tags/') ? REF.slice('refs/tags/'.length) : '';

// The tag must name the version package.json carries (v1.2.3), or that
// version with a word after it (v1.2.3-rehearsal.<sha>, a private run's).
function tagFits(tag, version) {
  return tag === `v${version}` || tag.startsWith(`v${version}-`);
}

// The installers every platform makes, and its part for the Tool Belt
// (scripts/kit/part.cjs), whatever the previous release had.
// The first release of a tool has no previous release to compare with.
const ALWAYS = {
  mac: [/-mac\.dmg$/, /-mac\.zip$/, /-part-mac\.tar\.gz$/],
  linux: [/-linux-x86_64\.AppImage$/, /^(?!.*-part-).*-linux-x86_64\.tar\.gz$/, /-part-linux-x86_64\.tar\.gz$/],
  windows: [/-windows-setup\.exe$/, /-windows-portable\.exe$/, /-windows\.zip$/, /-part-windows\.tar\.gz$/],
};

function fail(msg) {
  console.log(`::error::${msg}`);
  process.exit(1);
}

function gh(args, opts = {}) {
  return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...opts });
}

function ghJson(args) {
  const out = gh(args).trim();
  return out ? JSON.parse(out) : null;
}

// Every release of the repo, drafts included (a draft is not found by tag).
function releases() {
  const pages = ghJson(['api', '--paginate', '--slurp', `repos/${REPO}/releases?per_page=100`]) || [];
  return pages.flat();
}

function releaseFor(tag) {
  return releases().find((r) => r.tag_name === tag) || null;
}

// By the three numbers; on a tie the plain version ranks above any of its
// suffixed tags (v1.0.3 > v1.0.3-rehearsal.1), whatever the suffix says.
function cmpVersion(a, b) {
  const split = (v) => {
    const [main, ...rest] = v.replace(/^v/, '').split('-');
    return { nums: main.split('.').map((x) => Number(x) || 0), suffix: rest.join('-') };
  };
  const pa = split(a), pb = split(b);
  for (let i = 0; i < Math.max(pa.nums.length, pb.nums.length); i++) {
    if ((pa.nums[i] || 0) !== (pb.nums[i] || 0)) return (pa.nums[i] || 0) - (pb.nums[i] || 0);
  }
  if (!pa.suffix !== !pb.suffix) return pa.suffix ? -1 : 1;
  return 0;
}

// A tag with a word after the version (v1.0.3-rehearsal.x, -beta) is a
// rehearsal: a prerelease, never latest, never on npm.
const suffixed = (tag) => /^v\d+\.\d+\.\d+-/.test(tag);

// The published release just before this tag, by version.
function previousPublished(tag) {
  return releases()
    .filter((r) => !r.draft && !r.prerelease && /^v\d/.test(r.tag_name) && cmpVersion(r.tag_name, tag) < 0)
    .sort((a, b) => cmpVersion(b.tag_name, a.tag_name))[0] || null;
}

// The signed tag's message: first line the title, the rest what changed. The
// API gives it without the signature block; strip one anyway.
function tagMessage(tag) {
  const ref = ghJson(['api', `repos/${REPO}/git/ref/tags/${tag}`]);
  if (!ref || ref.object.type !== 'tag') return { title: tag, body: '' };
  const t = ghJson(['api', `repos/${REPO}/git/tags/${ref.object.sha}`]);
  const msg = String(t.message || '').replace(/-----BEGIN [\s\S]*$/, '').trim();
  const [first, ...rest] = msg.split('\n');
  return { title: (first || tag).trim(), body: rest.join('\n').trim() };
}

function expand(globs) {
  const found = [];
  for (const g of globs) {
    const dir = path.dirname(g);
    const re = new RegExp('^' + path.basename(g).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).sort()) {
      const p = path.join(dir, f);
      if (re.test(f) && fs.statSync(p).isFile() && !found.includes(p)) found.push(p);
    }
  }
  return found;
}

function draft() {
  if (!TAG) { console.log(EVENT === 'push' ? 'not a tag run: no draft' : `a ${EVENT} run builds only: no draft`); return; }
  const version = pkgOf().version;
  if (!tagFits(TAG, version)) fail(`The tag ${TAG} does not name the version package.json carries (${version}). Bump the version, commit, and tag that commit v${version}.`);
  const r = releaseFor(TAG);
  // Published already (a "Re-run all jobs" after only npm failed): its files
  // are kept as they are, since replacing one resets its download count, and
  // the run goes on to npm.
  if (r && !r.draft) { console.log(`${TAG} is already published: its files are kept, nothing to draft`); return; }
  if (r) { console.log(`${TAG} already has a draft, reusing it`); return; }
  const { title, body } = tagMessage(TAG);
  const notesFile = path.join(ROOT, '.github', 'release-notes.md');
  if (!fs.existsSync(notesFile)) fail('.github/release-notes.md is missing: it holds the download text every release carries');
  const parts = [];
  if (body) parts.push(`## What changed\n\n${body}`);
  parts.push(fs.readFileSync(notesFile, 'utf8').trim());
  parts.push('The files with `-part-` in the name are for Just Tool Belt: they hold the tool without its app engine and do not run on their own.');
  const prev = previousPublished(TAG);
  if (prev) parts.push(`**Full Changelog**: https://github.com/${REPO}/compare/${prev.tag_name}...${TAG}`);
  const out = path.join(require('node:os').tmpdir(), 'release-notes.md');
  fs.writeFileSync(out, parts.join('\n\n') + '\n');
  gh(['release', 'create', TAG, '--repo', REPO, '--draft', '--verify-tag', ...(suffixed(TAG) ? ['--prerelease'] : []), '--title', title, '--notes-file', out]);
  console.log(`drafted ${TAG}: ${title}`);
}

function handOver(platform, globs) {
  if (!ALWAYS[platform]) fail(`unknown platform '${platform}' (mac, linux or windows)`);
  const files = expand(globs);
  if (!files.length) fail(`No installers were built on ${platform}`);
  const version = pkgOf().version;
  const versioned = files.filter((f) => path.basename(f).includes(version));
  if (versioned.length) fail(`These carry the version ${version} in the name, which breaks the download links: ${versioned.map((f) => path.basename(f)).join(' ')}`);
  for (const re of ALWAYS[platform]) {
    if (!files.some((f) => re.test(path.basename(f)))) fail(`${platform} built no file matching ${re}`);
  }
  for (const f of files) console.log(`${path.basename(f)}  ${fs.statSync(f).size} bytes`);
  if (!TAG) { console.log('not a tag run: nothing handed over'); return; }
  const r = releaseFor(TAG);
  if (!r) fail(`There is no release for ${TAG} to hand the installers to`);
  if (!r.draft) { console.log(`${TAG} is already published: its files are kept, nothing handed over`); return; }
  gh(['release', 'upload', TAG, ...files, '--clobber', '--repo', REPO], { stdio: ['ignore', 'inherit', 'inherit'] });
  console.log(`handed ${files.length} file(s) to the ${TAG} draft`);
}

function publish() {
  if (!TAG) { console.log(`a ${EVENT} run, not a tag push: nothing to publish`); return; }
  if (!tagFits(TAG, pkgOf().version)) fail(`The tag ${TAG} does not name the version package.json carries (${pkgOf().version}); nothing is published`);
  const r = releaseFor(TAG);
  if (!r) fail(`There is no release for ${TAG}`);
  if (!r.draft) { console.log(`${TAG} is already published`); return; }
  const assets = ghJson(['api', `repos/${REPO}/releases/${r.id}/assets?per_page=100`]) || [];
  const ok = new Set(assets.filter((a) => a.state === 'uploaded' && a.size > 0).map((a) => a.name));
  for (const a of assets) console.log(`${a.name}  ${a.size} bytes  ${a.state}`);
  const missing = [];
  const prev = previousPublished(TAG);
  if (prev) for (const a of prev.assets) if (!ok.has(a.name)) missing.push(`${a.name} (in ${prev.tag_name})`);
  for (const [platform, res] of Object.entries(ALWAYS)) {
    for (const re of res) if (![...ok].some((n) => re.test(n))) missing.push(`a ${platform} file matching ${re}`);
  }
  if (missing.length) fail(`Not on the draft, uploaded and with a size: ${missing.join(', ')}. The draft is left unpublished; rerun the failed jobs.`);
  // A rerun of an older tag's draft after a newer release went out must not
  // take "latest" from it (releases/latest is what the download links serve).
  const newer = suffixed(TAG) ? { tag_name: 'every release (this is a rehearsal tag)' } : releases().find((x) => !x.draft && !x.prerelease && /^v\d/.test(x.tag_name) && cmpVersion(x.tag_name, TAG) > 0);
  gh(['api', '-X', 'PATCH', `repos/${REPO}/releases/${r.id}`, '-F', 'draft=false', '-f', `make_latest=${newer ? 'false' : 'true'}`], { stdio: ['ignore', 'ignore', 'inherit'] });
  console.log(`every file is there; published ${TAG}${newer ? ` (not latest: ${newer.tag_name} is newer)` : ''}`);
}

function npmReady() {
  const pkg = pkgOf();
  // A version npm already has is never published again, here or in a mirror:
  // a rerun after npm went out has nothing to do, and a dry run of it would
  // only fail on "cannot publish over". Asked first, so "Run workflow" on a
  // released tag stays green too.
  const name = process.env.NPM_NAME || pkg.name;
  let have = '';
  try {
    have = execFileSync('npm', ['view', `${name}@${pkg.version}`, 'version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], shell: process.platform === 'win32' }).trim();
  } catch (e) { have = ''; }
  if (have === pkg.version) { console.error(`${name} ${pkg.version} is already on npm`); console.log('already'); return; }
  const dry = (why) => { console.error(`${why}: npm gets a dry run only`); console.log('dry-run'); };
  if (!TAG) return dry(`a ${EVENT} run, not a tag push`);
  if (suffixed(TAG)) return dry(`${TAG} is a rehearsal tag`);
  const home = String((pkg.repository && (pkg.repository.url || pkg.repository)) || '')
    .replace(/^git\+/, '').replace(/\.git$/, '').replace(/^.*github\.com[/:]/, '');
  if (!home || home.toLowerCase() !== REPO.toLowerCase()) return dry(`${REPO} is not this tool's own repo (${home || 'package.json names none'})`);
  console.log('publish');
}

module.exports = { cmpVersion, expand, tagFits, suffixed, ALWAYS };
if (require.main !== module) return;

const [cmd, ...rest] = process.argv.slice(2);
if (['draft', 'hand-over', 'publish'].includes(cmd) && TAG && !REPO) fail('GITHUB_REPOSITORY is not set: this runs inside the release workflow');
if (cmd === 'draft') draft();
else if (cmd === 'hand-over') handOver(rest[0], rest.slice(1));
else if (cmd === 'publish') publish();
else if (cmd === 'npm-ready') npmReady();
else { console.error('usage: release.cjs draft | hand-over <platform> <glob>... | publish | npm-ready'); process.exit(2); }
