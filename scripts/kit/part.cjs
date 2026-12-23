/* PonderDev kit 1.5.2, built from kit/src. Do not edit: run bin/kit-sync. */
'use strict';
/*
 * The tool's own part, for the Tool Belt: what electron-builder just packed,
 * without Electron and without ffmpeg, so the belt can run it on its one
 * shared runtime with its one shared ffmpeg. The kit's one copy; bin/kit-sync
 * puts it in each tool as scripts/kit/part.cjs, and release.yml runs it in
 * every build job, after the installers are made:
 *
 *   node scripts/kit/part.cjs <mac|linux|windows>
 *
 * It writes dist/<Product>-part-<platform>.tar.gz (the name the platform's
 * installers carry: -mac, -linux-x86_64, -windows), holding:
 *   app.asar, app.asar.unpacked  the tool's code and its production modules
 *                                (or app/, for a tool built with asar off: Just JPEG's RAW worker),
 *                                exactly as the full app ships them
 *   models/, luts/, ...          its own data folders (extraResources)
 *   part.json                    name, version, platform, the Electron it was
 *                                built and tested with, whether it needs
 *                                ffmpeg, and the sha256 of every file
 * and prints the archive's sha256 for the catalogue. A part is only for the
 * belt: it is never linked from a tool's page.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const ROOT = process.cwd();
const SUFFIX = { mac: 'mac', linux: 'linux-x86_64', windows: 'windows' };
// Never part of a part: the runtime's own resources and the shared ffmpeg.
const SKIP = new Set(['ffmpeg', 'default_app.asar', 'app-update.yml']);

function fail(msg) {
  console.log(`::error::${msg}`);
  process.exit(1);
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

// A shared ffmpeg build is a folder (Fits' linux-x64/) with bin/ffmpeg and
// lib/ beside it: the belt's shared copy, never the part's.
function sharedBuild(dir) {
  return ['ffmpeg', 'ffmpeg.exe'].some((f) => fs.existsSync(path.join(dir, 'bin', f)));
}

// The packed app's resources folder for this platform.
function resourcesDir(platform, dist) {
  const tries = [];
  if (platform === 'mac') {
    // The universal build is the one shipped; a single-arch one is a leftover.
    const dirs = fs.existsSync(dist) ? fs.readdirSync(dist).sort((a, b) => (b === 'mac-universal') - (a === 'mac-universal') || a.localeCompare(b)) : [];
    for (const d of dirs) {
      const full = path.join(dist, d);
      if (!d.startsWith('mac') || !fs.statSync(full).isDirectory()) continue;
      for (const app of fs.readdirSync(full).filter((a) => a.endsWith('.app'))) tries.push(path.join(full, app, 'Contents', 'Resources'));
    }
  } else if (platform === 'linux') {
    tries.push(path.join(dist, 'linux-unpacked', 'resources'));
  } else {
    tries.push(path.join(dist, 'win-unpacked', 'resources'));
  }
  return tries.find((d) => fs.existsSync(path.join(d, 'app.asar')) || fs.existsSync(path.join(d, 'app', 'package.json'))) || null;
}

function walk(dir, base = dir, out = []) {
  for (const name of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const st = fs.lstatSync(full);
    if (st.isDirectory()) walk(full, base, out);
    else if (st.isFile()) out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

function make(platform, { root = ROOT, dist = path.join(root, 'dist') } = {}) {
  if (!SUFFIX[platform]) fail(`unknown platform '${platform}' (mac, linux or windows)`);
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const product = String(pkg.productName || pkg.name).replace(/\s+/g, '');
  const res = resourcesDir(platform, dist);
  if (!res) fail(`no packed app (app.asar, or app/ with asar off) under ${dist} for ${platform}: build the installers first`);

  const stage = path.join(dist, `part-${platform}`);
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });
  let needsFfmpeg = false;
  for (const name of fs.readdirSync(res).sort()) {
    const full = path.join(res, name);
    if (name === 'ffmpeg') {
      // The shared ffmpeg and ffprobe stay out; anything else a tool keeps in
      // that folder (Just Sound's deep-filter) is its own and goes in.
      needsFfmpeg = true;
      const own = fs.readdirSync(full).filter((f) => !/^ff(mpeg|probe)([-.]|$)/.test(f) && !sharedBuild(path.join(full, f)));
      for (const f of own) fs.cpSync(path.join(full, f), path.join(stage, 'ffmpeg', f), { recursive: true });
      continue;
    }
    if (SKIP.has(name) || name.endsWith('.lproj')) continue;
    const st = fs.statSync(full);
    // app.asar is the one file; every other part of a part is a folder.
    if (st.isDirectory() || name === 'app.asar') fs.cpSync(full, path.join(stage, name), { recursive: true });
  }

  let electron = '';
  try { electron = require(require.resolve('electron/package.json', { paths: [root] })).version; } catch (e) { electron = ''; }
  if (!electron) fail('electron is not installed here, so the part cannot say which runtime it was built with');

  const files = {};
  for (const rel of walk(stage)) files[rel] = sha256(path.join(stage, rel));
  const manifest = {
    part: 1,
    name: pkg.name,
    productName: pkg.productName || pkg.name,
    version: pkg.version,
    platform,
    arch: platform === 'mac' ? 'universal' : 'x64',
    electron,
    ffmpeg: needsFfmpeg,
    files,
  };
  fs.writeFileSync(path.join(stage, 'part.json'), JSON.stringify(manifest, null, 2) + '\n');

  const out = path.join(dist, `${product}-part-${SUFFIX[platform]}.tar.gz`);
  fs.rmSync(out, { force: true });
  // tar is on every runner (bsdtar on Windows and the Mac, GNU tar on Linux).
  // Relative paths only: Windows' tar reads C: as a host.
  execFileSync('tar', ['-czf', path.relative(stage, out), '.'], { cwd: stage, stdio: 'inherit' });
  fs.rmSync(stage, { recursive: true, force: true });
  const sum = sha256(out);
  console.log(`${path.basename(out)}  ${fs.statSync(out).size} bytes  sha256 ${sum}  (${Object.keys(files).length} files, Electron ${electron}${needsFfmpeg ? ', needs ffmpeg' : ''})`);
  return { file: out, sha256: sum, manifest };
}

module.exports = { make, resourcesDir, sharedBuild, SUFFIX };
if (require.main === module) make(process.argv[2]);
