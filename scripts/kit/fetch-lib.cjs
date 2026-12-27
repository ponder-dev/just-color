/* PonderDev kit 1.9.0, built from kit/src. Do not edit: run bin/kit-sync. */
'use strict';

/*
 * The decisions in fetch-ffmpeg.mjs that a test can reach: which builds a run
 * fetches, what unpacks a zip on this machine, and whether a build may ship.
 */

// --all is everything a release needs; --mac, --win and --linux are one
// platform's builds, for the matching dist script; with none, this machine's.
const ALL = [['darwin', 'x64'], ['darwin', 'arm64'], ['win32', 'x64'], ['linux', 'x64']];

function wanted(argv, platform, arch) {
  if (argv.includes('--all')) return ALL;
  const picked = [];
  if (argv.includes('--mac')) picked.push(...ALL.filter(([p]) => p === 'darwin'));
  if (argv.includes('--win')) picked.push(...ALL.filter(([p]) => p === 'win32'));
  if (argv.includes('--linux')) picked.push(...ALL.filter(([p]) => p === 'linux'));
  return picked.length ? picked : [[platform, arch]];
}

// Windows has no unzip, but since Windows 10 it has tar (bsdtar), which reads
// zips. Elsewhere unzip is the common one, and GNU tar cannot read a zip.
function unzipCommand(platform, zip, dir) {
  return platform === 'win32'
    ? ['tar', ['-xf', zip, '-C', dir]]
    : ['unzip', ['-oq', zip, '-d', dir]];
}

/*
 * The licence check.
 *
 * Nothing is allowed to sit in vendor/ without saying how it was built.
 * ffmpeg embeds its configure line in the binary, so any build can be asked,
 * and three answers matter:
 *
 *   --enable-nonfree   Fatal. It marks a build that has been combined with
 *                      code whose terms the GPL cannot be combined with, and
 *                      such a build says so itself: "nonfree and
 *                      unredistributable". Nobody may redistribute it, us
 *                      included, whatever the app around it is licensed as.
 *   --enable-gpl       Required. Without it the licence story in
 *                      THIRD-PARTY-NOTICES.md is not the one being told.
 *   --enable-<name>    Required in ffmpeg for each encoder kit.json names in
 *                      ffmpeg.needs (libx264 when it names none). ffprobe never
 *                      encodes, so it is not asked.
 *
 * --enable-version3 is reported but never enforced: it decides whether the
 * build is GPL v2 or later or GPL v3 or later, which the notices have to state
 * correctly, and both are fine to ship.
 */

const NONFREE_MARK = 'nonfree and unredistributable';

// The configuration line ffmpeg -version prints, without its label.
function configFromVersion(out) {
  const line = String(out).split('\n').find((l) => l.startsWith('configuration:'));
  return line ? line.slice('configuration:'.length).trim() : '';
}

// A build for another platform cannot be executed here, and refusing to check
// it would mean the cross builds in a release were the only ones nobody ever
// looked at. The configure line is a plain string inside the executable, so it
// can be read out of any of them without running anything.
function configFromBytes(buf) {
  let at = buf.indexOf('--enable-gpl');
  if (at === -1) at = buf.indexOf('--prefix=');
  if (at === -1) return '';
  let start = at;
  let end = at;
  const printable = (b) => b >= 0x20 && b < 0x7f;
  while (start > 0 && printable(buf[start - 1])) start--;
  while (end < buf.length && printable(buf[end])) end++;
  // The run may start with the format string ffmpeg prints the line through,
  // so begin at the first flag rather than at whatever came before it.
  const text = buf.toString('latin1', start, end);
  const flag = text.indexOf('--');
  return (flag === -1 ? text : text.slice(flag)).trim();
}

// Why this build may not ship, or null when it may. `marked` is whether the
// binary carries the nonfree self-report anywhere in its bytes.
// `needs` is the encoders the tool cannot do without (kit.json, ffmpeg.needs).
function licenceProblem(tool, config, marked, needs = ['libx264']) {
  if (marked || /--enable-nonfree\b/.test(config)) {
    return 'This build is nonfree. It reports itself as "nonfree and unredistributable",\n' +
      '  which means nobody may redistribute it, so it cannot ship inside this app.';
  }
  if (!config) return 'No ffmpeg configure line in this file. It may not be an ffmpeg build at all.';
  if (!/--enable-gpl\b/.test(config)) {
    return 'Not built with --enable-gpl, so it is not the build the notices describe.';
  }
  const without = tool === 'ffmpeg' && needs.find((n) => !carries(config, n));
  return without ? `No ${without} in this build, and this app cannot do without it.` : null;
}

const carries = (config, name) => new RegExp(`--enable-${name}(?![\\w-])`).test(config);

function licenceOf(config) {
  return /--enable-version3\b/.test(config) ? 'GPL v3 or later' : 'GPL v2 or later';
}

module.exports = {
  wanted, unzipCommand, ALL,
  NONFREE_MARK, configFromVersion, configFromBytes, licenceProblem, licenceOf,
};
