/* PonderDev kit 1.9.0, built from kit/src. Do not edit: run bin/kit-sync. */
/*
 * Puts ffmpeg and ffprobe into vendor/ffmpeg, and refuses to leave anything
 * there that the tool would not be allowed to ship.
 *
 *   node scripts/kit/fetch-ffmpeg.mjs             this machine's platform and arch
 *   node scripts/kit/fetch-ffmpeg.mjs --all       every build a release needs
 *   node scripts/kit/fetch-ffmpeg.mjs --mac       (or --win, --linux) one platform's builds
 *   node scripts/kit/fetch-ffmpeg.mjs --verify    check what is already there, fetch nothing
 *
 * What differs between tools is in kit.json:
 *
 *   "ffmpeg": {
 *     "needs": ["libx264"],            encoders ffmpeg must carry (this is the default)
 *     "check": "src/buildcheck.cjs",   the tool's own check instead: encoderProblem(config, tool)
 *     "linux": "shared"                Linux x64 as programs and libraries in linux-x64/
 *   }
 *
 * The binaries are 40 to 150MB each, they are not ours to redistribute through
 * our own git history, and they change on someone else's schedule. So vendor/
 * is ignored and this fetches on demand.
 *
 * If a host moves, drop the binaries into vendor/ffmpeg by hand under these
 * names and run --verify. Nothing else in the app cares where they came from:
 *
 *   ffmpeg-darwin-x64    ffmpeg-darwin-arm64    ffmpeg-linux-x64    ffmpeg-win32-x64.exe
 *   ffprobe-darwin-x64   ffprobe-darwin-arm64   ffprobe-linux-x64   ffprobe-win32-x64.exe
 *
 * The names carry the platform as well as the arch because Linux and macOS
 * both call themselves x64. src/kit/binaries.cjs looks for exactly these names,
 * and first for a shared build: linux-x64/bin/ffmpeg and ffprobe, and
 * linux-x64/lib/ with FFmpeg's libraries under their sonames.
 *
 * This script is also part of the licence notice. THIRD-PARTY-NOTICES.md says
 * which published builds are bundled; this is the record of where they came
 * from and what was checked before they were accepted (fetch-lib.cjs says what
 * is refused and why).
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { download } from './fetch-cache.mjs';

const need = createRequire(import.meta.url);
const {
  wanted: wantedBuilds, unzipCommand, NONFREE_MARK, configFromVersion, configFromBytes, licenceProblem, licenceOf,
} = need('./fetch-lib.cjs');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const vendor = path.join(root, 'vendor', 'ffmpeg');
const settings = (fs.existsSync(path.join(root, 'kit.json')) && need(path.join(root, 'kit.json')).ffmpeg) || {};
const TOOLS = ['ffmpeg', 'ffprobe'];

// Every build comes from our own copies of the exact published files, at
// github.com/ponder-dev/ffmpeg-builds (where each came from, its configure line,
// FFmpeg's source), so no third party's download page can break a build, and a
// build made today and one made next month ship the same ffmpeg. Each is checked
// against its SHA-256 here before anything is taken out of it. Their publishers,
// for the record: evermeet.cx (Mac, Intel, FFmpeg 9.1), osxexperts.net (Mac,
// Apple silicon, FFmpeg 9.0, no longer served there), BtbN's GPL builds of FFmpeg
// at ae9f4540cb (Windows, and Linux x64 shared), John Van Sickle's static FFmpeg
// 7.0.2 (Linux).
const OWN = 'https://github.com/ponder-dev/ffmpeg-builds/releases/download/';
const MAC = {
  x64: {
    ffmpeg: { file: 'ffmpeg-9.1-darwin-x64', sha256: '1e3026f19f8b8d67c5fa0987aa3bac376d45c7b0e0485dc22515fc011546f8c2' },
    ffprobe: { file: 'ffprobe-9.1-darwin-x64', sha256: '272759075855b9d34a37b60dfef2274f599f12fe97735019aa5c763a2bf89e75' },
  },
  arm64: {
    ffmpeg: { file: 'ffmpeg-9.0-darwin-arm64', sha256: '591260c945d0eef150e3bf82b0ef988bd36a9cecc18ff05d6679617159f0a95e' },
    ffprobe: { file: 'ffprobe-9.0-darwin-arm64', sha256: 'e11c17e8200b3ee4c4c186d245e2b4053f01d56957336c1817fca0b997469106' },
  },
};
const WINDOWS = { file: 'windows-1/ffmpeg-N-129166-gae9f4540cb-win64-gpl.zip', sha256: '4f7e54b17b37ee7d8c539129efb839291929f27998f00f812828aeed1be9ce14' };
const LINUX = {
  x64: { file: 'linux-1/ffmpeg-7.0.2-amd64-static.tar.xz', sha256: 'abda8d77ce8309141f83ab8edf0596834087c52467f6badf376a6a2a4c87cf67' },
  arm64: { file: 'linux-1/ffmpeg-7.0.2-arm64-static.tar.xz', sha256: 'f4149bb2b0784e30e99bdda85471c9b5930d3402014e934a5098b41d0f7201b1' },
};
// About 210MB unpacked, where the two static programs are 340MB.
const LINUX_SHARED = { file: 'linux-1/ffmpeg-N-129166-gae9f4540cb-linux64-gpl-shared.tar.xz', sha256: '9e2962a0f2a32fe3a005b969e91d04a419ae812fd1087246e66c6f1d176bd694' };

const verifyOnly = process.argv.includes('--verify');
const wanted = wantedBuilds(process.argv, process.platform, process.arch);

fs.mkdirSync(vendor, { recursive: true });

function sh(cmd, args) {
  return execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'] }).toString();
}

/** Downloads one of the files above and calls use(folder it is in, its path); the folder goes away after. */
async function fetched({ file, sha256 }, use) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ffmpeg-fetch-'));
  try {
    console.log(`  fetching ${path.basename(file)}`);
    const dest = path.join(tmp, 'download');
    await download(OWN + file, dest, { timeoutMs: 900_000, sha256 });
    await use(tmp, dest);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

// The archives nest everything under a versioned folder, so go and find it.
function findFile(dir, name) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const hit = entry.isDirectory() ? findFile(full, name) : entry.name === name && full;
    if (hit) return hit;
  }
  return null;
}

function install(from, target) {
  if (!from) throw new Error(`${path.basename(target)} was not in the archive`);
  fs.copyFileSync(from, target);
  fs.chmodSync(target, 0o755);
}

function inspect(file, platform) {
  // The self-report is read from the bytes either way, because a nonfree build
  // announces itself in a string that -version does not print.
  const buf = fs.readFileSync(file);
  const marked = buf.indexOf(NONFREE_MARK) !== -1;
  // Same platform is worth attempting whatever the arch says: a mac may run
  // both, one through Rosetta. If the spawn fails (wrong arch, no Rosetta, a
  // quarantined download, a missing library), the byte scan picks it up rather
  // than let an execution problem look like a clean pass.
  if (platform === process.platform) {
    try {
      const out = execFileSync(file, ['-version'], { stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 8 * 1024 * 1024 }).toString();
      return { how: 'ran it', config: configFromVersion(out), marked };
    } catch { /* fall through to the bytes */ }
  }
  return { how: 'read the configure line out of the binary', config: configFromBytes(buf), marked };
}

const checked = new Map();

function check(file, tool, platform, fresh) {
  const { how, config, marked } = inspect(file, platform);
  const own = settings.check && need(path.join(root, settings.check)).encoderProblem;
  const why = licenceProblem(tool, config, marked, own ? [] : settings.needs) || (own ? own(config, tool) : null);
  if (why) {
    // A binary this run downloaded is deleted on refusal, because leaving it
    // there means the next run finds it and skips the fetch. One that was
    // already there is somebody's own file: say what is wrong with it loudly and
    // let them remove it.
    if (fresh) fs.rmSync(file, { force: true });
    throw new Error(
      `${path.basename(file)} refused.\n  ${why}\n  configuration: ${config || '(none found)'}\n` +
      (fresh
        ? '  It has been deleted rather than left where a build would pick it up.'
        : `  Delete ${file} and fetch a build that passes.`),
    );
  }
  checked.set(file, licenceOf(config));
  console.log(`  ${path.relative(vendor, file)}: ${licenceOf(config)}, not nonfree (${how})`);
}

async function mac(arch) {
  for (const tool of TOOLS) {
    const target = path.join(vendor, `${tool}-darwin-${arch}`);
    const have = fs.existsSync(target);
    const { file, sha256 } = MAC[arch][tool];
    if (!have) await fetched({ file: `macos-1/${file}`, sha256 }, (tmp, got) => install(got, target));
    check(target, tool, 'darwin', !have);
  }
}

// Windows and static Linux: both programs out of one archive.
async function pair(build, platform, arch, unpack) {
  const ext = platform === 'win32' ? '.exe' : '';
  const target = (t) => path.join(vendor, `${t}-${platform}-${arch}${ext}`);
  const missing = TOOLS.filter((t) => !fs.existsSync(target(t)));
  if (missing.length) {
    await fetched(build, (tmp, got) => {
      sh(...unpack(got, tmp));
      for (const t of missing) install(findFile(tmp, t + ext), target(t));
    });
  }
  for (const t of TOOLS) check(target(t), t, platform, missing.includes(t));
}

const untar = (file, dir) => ['tar', ['xf', file, '-C', dir]];

// The shared build: bin/{ffmpeg,ffprobe}, and lib/ with each library under the
// name the programs ask for (its soname), as a plain file, since a link may not
// survive packing. The single static files of an older fetch are removed, so a
// build carries one ffmpeg, not two.
async function linuxShared() {
  const dir = path.join(vendor, 'linux-x64');
  const have = TOOLS.every((t) => fs.existsSync(path.join(dir, 'bin', t))) && fs.existsSync(path.join(dir, 'lib'));
  if (!have) {
    await fetched(LINUX_SHARED, (tmp, got) => {
      sh(...untar(got, tmp));
      const top = path.dirname(path.dirname(findFile(tmp, 'ffmpeg') || ''));
      if (!fs.existsSync(path.join(top, 'lib'))) throw new Error('the shared linux archive has no lib/ beside bin/');
      fs.rmSync(dir, { recursive: true, force: true });
      for (const d of ['bin', 'lib']) fs.mkdirSync(path.join(dir, d), { recursive: true });
      for (const t of TOOLS) install(path.join(top, 'bin', t), path.join(dir, 'bin', t));
      for (const name of fs.readdirSync(path.join(top, 'lib')).filter((n) => /\.so\.\d+$/.test(n))) {
        fs.copyFileSync(fs.realpathSync(path.join(top, 'lib', name)), path.join(dir, 'lib', name));
      }
    });
  }
  for (const t of TOOLS) fs.rmSync(path.join(vendor, `${t}-linux-x64`), { force: true });
  for (const t of TOOLS) check(path.join(dir, 'bin', t), t, 'linux', !have);
}

function verify() {
  const present = fs.readdirSync(vendor).sort();
  const names = present.filter((f) => /^(ffmpeg|ffprobe)-/.test(f));
  const shared = present.filter((f) => /^linux-[a-z0-9]+$/.test(f));
  // Nothing to check is not a pass: a release that runs --verify on an empty
  // folder has nothing to ship.
  if (!names.length && !shared.length) throw new Error('vendor/ffmpeg is empty. Run this without --verify to fetch.');
  for (const name of names) {
    const [, tool, platform] = /^(ffmpeg|ffprobe)-([a-z0-9]+)-([a-z0-9]+)(?:\.exe)?$/.exec(name) || [];
    if (tool) check(path.join(vendor, name), tool, platform, false);
    else console.log(`  skipping ${name}, not a name this app looks for`);
  }
  for (const dir of shared) {
    if (!fs.existsSync(path.join(vendor, dir, 'lib'))) throw new Error(`vendor/ffmpeg/${dir} has no lib/, so its programs cannot start`);
    for (const t of TOOLS) check(path.join(vendor, dir, 'bin', t), t, 'linux', false);
  }
}

function sizeOf(p) {
  const st = fs.statSync(p);
  return st.isDirectory() ? fs.readdirSync(p).reduce((n, f) => n + sizeOf(path.join(p, f)), 0) : st.size;
}

async function main() {
  if (verifyOnly) verify();
  else {
    for (const [platform, arch] of wanted) {
      console.log(`${platform} ${arch}`);
      if (platform === 'darwin') await mac(arch);
      else if (platform === 'win32') await pair(WINDOWS, 'win32', 'x64', (file, dir) => unzipCommand(process.platform, file, dir));
      else if (platform === 'linux' && arch === 'x64' && settings.linux === 'shared') await linuxShared();
      else if (platform === 'linux' && LINUX[arch]) await pair(LINUX[arch], 'linux', arch, untar);
      else console.log('  no automatic source for this platform, install ffmpeg yourself');
    }
  }

  console.log('\nvendor/ffmpeg now holds:');
  for (const f of fs.readdirSync(vendor).sort()) {
    const full = path.join(vendor, f);
    const licence = checked.get(full) || checked.get(path.join(full, 'bin', 'ffmpeg'));
    console.log(' ', f.padEnd(24), `${(sizeOf(full) / 1e6).toFixed(0)}MB`.padStart(6), licence ? ` ${licence}` : '  not checked this run');
  }
}

try {
  await main();
} catch (err) {
  // These failures are the point of the script, so they get read rather than
  // grepped out of a stack trace.
  console.error(`\n${err.message}\n`);
  process.exit(1);
}
