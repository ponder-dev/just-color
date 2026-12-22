'use strict';

/*
 * Turning a grade into one ffmpeg run.
 *
 * Knows nothing about Electron, so the whole export path can be driven from a
 * plain node script and a command line tool can exist at all. Whatever is
 * driving supplies the binary paths and turns the callbacks into progress.
 *
 * The file is split along the only line that matters for testing:
 *
 *   buildRender()  pure. No spawn, no fs, no await. Given a job and the
 *                  measurements taken from the video, it returns the exact
 *                  ffmpeg argument list. A wrong filter does not throw: it
 *                  produces a video that is the wrong color, and the only way
 *                  to catch that without watching every export is to look at
 *                  what was actually asked of ffmpeg.
 *
 *   probeStats()   impure. Measures the picture.
 *   probe()        impure. Reads the video.
 *   render()       impure. Spawns, then renames into place.
 *
 * Nothing in here decides anything about the grade. Every number it prints
 * came out of plan.js, which is also where preview.js gets its numbers, so the
 * export and the preview cannot quietly stop describing the same transform.
 *
 * The video is only ever read. The one path this writes to is the one the
 * caller asked for, and even that is written beside itself first and renamed
 * into place, so an interrupted export cannot leave a half file where a good
 * one was.
 *
 * This file makes no network calls and has no way to make one. See
 * test/safety.test.cjs, which reads this source back and fails if the
 * vocabulary of one ever appears in it.
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const plan = require('./plan.js');

// What this file says to a person goes through plan's words (plan.useWords):
// English for the command line, the window's language once main hands its
// words over. ffmpeg's and ffprobe's own lines are passed on as they wrote them.
const say = () => plan.words();

const cancelledError = () => Object.assign(new Error(say().t('Cancelled')), { cancelled: true });

/*
 * crf 18 rather than the 19 a plain re-encode would use.
 *
 * Grading pushes contrast, and pushing contrast is exactly how a smooth
 * gradient in the source turns into visible steps in the output. A sky or a
 * skin tone is the thing people notice, and one crf step is cheap next to it.
 */
const DEFAULTS = {
  crf: 18,
  preset: 'fast',
  audio: 'copy',
  audioKbps: 256,
  lossless: false,
  fullGrain: false,
  oldTiming: false,
};

/*
 * Sound is copied across untouched by default.
 *
 * Nothing here changes the audio, so re-encoding it would throw away quality
 * for no reason, and copying is instant. It only fails when the source carries
 * something an mp4 cannot hold, and then aac is the fallback. See render: the
 * fallback is a second run rather than a guess, because the codec list ffmpeg
 * will accept is ffmpeg's business and it already knows how to say no.
 */
const AUDIO_MODES = ['copy', 'aac', 'none'];

/*
 * Every frame keeps the time it had.
 *
 * Left to itself ffmpeg lays an MP4's frames on an even grid at the frame
 * rate, so a picture that starts a fraction of a frame after its sound (common
 * in footage from cameras and other containers) was moved to the next grid
 * line: the file came out longer than the original, and a player or editor
 * that reads it at a fixed rate counted one frame more. passthrough keeps each
 * frame once, and the demux time base keeps its time exactly. An ffmpeg too
 * old for these words (before 6.1) is given its own older one instead.
 */
const TIMING = ['-fps_mode', 'passthrough', '-enc_time_base:v', 'demux'];
const OLD_TIMING = ['-vsync', '0'];

function timingRefused(err) {
  const text = String((err && (err.stderr || err.message)) || '');
  return /Unrecognized option '(fps_mode|enc_time_base)|Invalid time base|'demux'/i.test(text);
}

/** A handle the caller can cancel through. */
function control() {
  return {
    child: null,
    cancelled: false,
    cancel() {
      this.cancelled = true;
      if (this.child) this.child.kill();
    },
  };
}

/*
 * Putting a path inside a filter argument.
 *
 * lavfi parses a filter graph in two passes and both of them eat characters.
 * The graph pass splits on , ; [ ] and unescapes \ and ' along the way; then
 * the filter's own option pass splits on : and unescapes \ and ' again. So a
 * character special to both has to be escaped twice, which is why a colon
 * comes out as \\: and an apostrophe as \\\'. A mac account named after
 * somebody with an apostrophe in the surname, or a folder with a colon in it,
 * is enough to hit this.
 *
 * The app this was ported from dodged the whole thing by copying the .cube
 * file into a temp folder under a name it knew was safe, because "lavfi filter
 * args choke on spaces and quotes in paths". That workaround is deliberately
 * not brought across. It copies a file the person did not ask to have copied,
 * it leaves the temp copy behind whenever the export fails, it doubles the
 * disk cost of a large LUT, and it stops working the moment the awkward name
 * is in the folder the app itself lives in, which for a mac bundle it very
 * often is. Escaping properly costs eight lines and covers both.
 *
 * These escapes are the same ones a sibling tool arrived at and checked
 * against real ffmpeg rather than against a reading of the documentation.
 */
const FILTER_ESCAPES = {
  '\\': '\\\\\\\\',
  "'": "\\\\\\'",
  ':': '\\\\:',
  ',': '\\,',
  ';': '\\;',
  '[': '\\[',
  ']': '\\]',
};

function escapeFilterValue(value) {
  return String(value).replace(/[\\':,;[\]]/g, (c) => FILTER_ESCAPES[c]);
}

// ---------- the grade, printed ----------

/*
 * The description out of plan.js, printed as ffmpeg filters.
 *
 * Every number here arrived rounded to the precision it is printed at, so
 * toFixed only decides how many zeroes to show rather than what the value is.
 * That is what lets the shader be handed the same numbers.
 *
 * One deliberate difference from the app this came from: the eq parameters are
 * always written in the same order, where the original wrote them in two
 * different orders in two different places. eq applies its parameters in a
 * fixed internal order whatever order they are given in, so this changes the
 * string and not the picture, and it means there is one formatter rather than
 * two that have to be kept in step.
 */
function buildGradeFilters(coefficients) {
  const c = coefficients || {};
  const parts = [];

  if (c.levels) {
    const lo = c.levels.lo.toFixed(4);
    const hi = c.levels.hi.toFixed(4);
    parts.push(
      `colorlevels=rimin=${lo}:gimin=${lo}:bimin=${lo}` +
      `:rimax=${hi}:gimax=${hi}:bimax=${hi}`
    );
  }

  if (c.curve) {
    // The four control points, and only those. ffmpeg fits its own natural
    // cubic spline through them, which is the same spline plan.js solved for
    // the preview. The two agree by construction rather than by test: nothing
    // in node can render a frame to check it.
    parts.push(`curves=all='0/0 0.25/${c.curve.p1.toFixed(3)} 0.75/${c.curve.p3.toFixed(3)} 1/1'`);
  }

  if (c.mix) {
    parts.push(
      `colorchannelmixer=rr=${c.mix.rr.toFixed(3)}` +
      `:gg=${c.mix.gg.toFixed(3)}:bb=${c.mix.bb.toFixed(3)}`
    );
  }

  if (c.eq) {
    const eq = [];
    if (c.eq.gamma != null) eq.push(`gamma=${c.eq.gamma.toFixed(3)}`);
    if (c.eq.brightness != null) eq.push(`brightness=${c.eq.brightness.toFixed(3)}`);
    if (c.eq.contrast != null) eq.push(`contrast=${c.eq.contrast.toFixed(3)}`);
    if (c.eq.saturation != null) eq.push(`saturation=${c.eq.saturation.toFixed(3)}`);
    if (eq.length) parts.push(`eq=${eq.join(':')}`);
  }

  return parts;
}

/*
 * A look, printed as ffmpeg filters.
 *
 * Same rule as the grade: every number came out of plan.js, so the shader is
 * working from the same table rather than from a second copy of these values
 * written by hand. In the app this came from those two copies disagreed.
 */
function buildLookFilters(look) {
  if (!look) return [];
  const parts = [];

  // Chroma bleed. Red pulled one way, blue the other, which is what a tape
  // does when the color carrier drifts out of step with the luma.
  if (look.chromaShiftPx) {
    const rh = Math.round(look.chromaShiftPx);
    const rv = Math.round(look.chromaLiftPx);
    parts.push(`rgbashift=rh=${rh}:bh=${-rh}${rv ? `:rv=${rv}` : ''}`);
  }

  // Soft tape focus. The preview cannot afford a real gaussian blur per frame,
  // so this stage exists in the export only and the preview reads very
  // slightly sharper than the file it is predicting.
  if (look.blurSigma) parts.push(`gblur=sigma=${look.blurSigma}`);

  if (look.noise) parts.push(`noise=alls=${look.noise}:allf=${look.noiseFlags}`);

  // Scanlines, as a multiplier on luma that repeats down the frame. Chroma is
  // passed through untouched, or the lines would tint as well as darken.
  if (look.scanlineDepth && look.scanlinePeriod) {
    const depth = look.scanlineDepth.toFixed(3);
    parts.push(
      `geq=lum='lum(X,Y)*(1-${depth}*mod(Y,${look.scanlinePeriod}))'` +
      `:cb='cb(X,Y)':cr='cr(X,Y)'`
    );
  }

  const eq = [];
  if (look.contrast !== 1) eq.push(`contrast=${look.contrast.toFixed(3)}`);
  if (look.saturation !== 1) eq.push(`saturation=${look.saturation.toFixed(3)}`);
  if (eq.length) parts.push(`eq=${eq.join(':')}`);

  if (look.vignette && look.vignetteAngle) parts.push(`vignette=${look.vignetteAngle}`);

  return parts;
}

/**
 * The grade a job is asking for, as coefficients.
 *
 * 'auto' means derive it from what was measured. Anything else is the sliders
 * as they stand. Exported because the window needs the same answer to feed the
 * preview, and asking for it here rather than working it out twice is the
 * whole point of the arrangement.
 */
function gradeFor(job, measurements) {
  const j = job || {};
  if (j.grade === 'auto') return plan.autoCorrection((measurements || {}).stats);
  return plan.gradeCoefficients(j.grade);
}

/*
 * PURE. Job plus measurements in, ffmpeg arguments out.
 *
 * The whole color chain, in the order it has to run:
 *
 *   1. The conversion LUT, if there is one. First, always. A conversion LUT is
 *      built to be shown log footage, and showing it something already graded
 *      produces a picture that is wrong in a way that looks almost right,
 *      which is the worst kind. Getting this backwards is easy and quiet.
 *   2. The grade.
 *   3. The look.
 *   4. The pixel format the encoder wants.
 *
 * The returned args deliberately stop short of the destination path: render()
 * appends the temp file it is about to write. That keeps this function free of
 * anything to do with the filesystem, and lets a test assert the whole command
 * apart from one name that changes every run.
 */
function buildRender(job = {}, measurements = {}, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const videoPath = job.videoPath || job.video;
  if (!videoPath) throw new Error(say().t('There is no video to grade'));
  if (!AUDIO_MODES.includes(o.audio)) throw new Error(say().t('Unknown audio mode: {mode}', { mode: o.audio }));

  const stages = [];

  if (job.lut) {
    // The long form file= rather than the lut3d=<path> shorthand, so a path
    // containing an = sign is not read as an option of its own.
    stages.push(`lut3d=file=${escapeFilterValue(job.lut)}`);
  }

  stages.push(...buildGradeFilters(gradeFor(job, measurements)));
  stages.push(...buildLookFilters(plan.lookCoefficients(job.look)));

  /*
   * yuv420p at the end, and nothing forced at the front.
   *
   * Everything in the chain negotiates its own working format with ffmpeg, and
   * eq in particular only runs on planar YUV. Pinning a higher precision at
   * the head would cost more than it bought, because the chain would have to
   * come back down for eq anyway. Ten bit footage graded hard can still band,
   * and choosing what to do about that is a decision worth making on purpose
   * rather than here.
   */
  // libx264 refuses yuv420p at an odd width or height, so an odd sized clip
  // loses its last row or column rather than failing the whole export. A crop,
  // not a scale, so no pixel that stays is resampled.
  // A side of 1 pixel would crop to nothing, so that one is padded instead.
  const w = Number(measurements.width);
  const h = Number(measurements.height);
  if (w % 2 === 1 || h % 2 === 1) {
    stages.push(w === 1 || h === 1
      ? 'pad=ceil(iw/2)*2:ceil(ih/2)*2'
      : 'crop=trunc(iw/2)*2:trunc(ih/2)*2:0:0');
  }
  stages.push('format=yuv420p');
  const filter = stages.join(',');

  let audioArgs;
  if (o.audio === 'none' || measurements.hasAudio === false) {
    // A video with no sound gets none rather than an empty stream, which some
    // players show as a broken track.
    audioArgs = ['-an'];
  } else if (o.audio === 'aac') {
    audioArgs = ['-c:a', 'aac', '-b:a', `${o.audioKbps}k`];
  } else {
    audioArgs = ['-c:a', 'copy'];
  }

  /*
   * The lossless intermediate, for a step that is not the last one.
   *
   * x264 at a quantiser of 0 is mathematically lossless, so the graded frames
   * come out exactly as the filter chain made them, in the same 8 bit 4:2:0
   * as a normal export, and the next tool reads them without a second
   * generation of compression. The price is size, several times a normal
   * export, and a High 4:4:4 Predictive stream that some players will not
   * open, which is acceptable for a file only another tool reads. Sound is
   * handled exactly as it is otherwise: copied untouched, which loses nothing.
   */
  const quality = o.lossless ? ['-qp', '0'] : ['-crf', String(o.crf)];
  // A look made of noise is held to a bitrate ceiling over the quality setting
  // (plan.GRAIN_CAP), unless full size was asked for.
  const limit = plan.sizeLimit(job.look, measurements, { fullGrain: o.fullGrain, lossless: o.lossless });
  if (limit) quality.push('-maxrate', `${limit.kbps}k`, '-bufsize', `${limit.bufferKbps}k`);

  const args = [
    '-hide_banner', '-nostats', '-progress', 'pipe:1', '-y',
    '-i', videoPath,
    '-vf', filter,
    ...(o.oldTiming ? OLD_TIMING : TIMING),
    '-c:v', 'libx264', '-preset', o.preset, ...quality, '-pix_fmt', 'yuv420p',
    ...audioArgs,
    '-movflags', '+faststart',
  ];

  return { args, filter, durationSec: Number(measurements.duration) || 0 };
}

// ---------- the LUT library ----------

/**
 * The LUTs available to choose from.
 *
 * Folders in, a list out, in the order the folders were given. The app this
 * came from reached into Electron for the one folder it knew about and created
 * that folder as a side effect of listing it, which is why this takes the
 * folders as an argument and creates nothing: the whole grading path has to
 * run from a plain node script, and a function called list should not make
 * anything.
 *
 * A folder that is not there yet is not an error. Somebody who has never added
 * a LUT has no folder, and being told so is not useful.
 *
 * Sorted within each folder, because the order a directory hands its entries
 * back in is not the same on every filesystem, and a list that reshuffles
 * itself between launches is its own small bug.
 */
function listLuts(folders) {
  const list = [];
  for (const entry of (Array.isArray(folders) ? folders : [folders]).filter(Boolean)) {
    const dir = typeof entry === 'string' ? entry : entry.dir;
    const builtIn = typeof entry === 'string' ? false : !!entry.builtIn;
    if (!dir) continue;

    let names;
    try {
      names = fs.readdirSync(dir);
    } catch (e) {
      continue; // no folder yet, or nothing readable in it
    }

    names
      .filter((f) => plan.LUT_EXTENSIONS.includes(path.extname(f).toLowerCase()))
      .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
      .forEach((f) => {
        list.push({
          name: f.slice(0, f.length - path.extname(f).length),
          path: path.join(dir, f),
          builtIn,
        });
      });
  }
  return list;
}

/**
 * A .cube as text, for the preview to parse and load onto the card.
 *
 * The export hands ffmpeg the path and lets it read the file itself, so this
 * exists only for the preview, which has no way to reach a disk and is not
 * going to grow one. Null rather than a throw: a LUT that has been deleted or
 * unplugged since it was chosen should leave the preview ungraded rather than
 * take the window down.
 */
function readLut(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (e) {
    return null;
  }
}

// ---------- reading the video ----------

function runCapture(bin, args, { timeout = 0 } = {}) {
  return new Promise((resolve) => {
    const child = spawn(bin, args, { windowsHide: true });
    const timer = timeout ? setTimeout(() => child.kill(), timeout) : null;
    let out = '';
    let err = '';
    if (child.stdout) child.stdout.on('data', (c) => { out += c; });
    if (child.stderr) child.stderr.on('data', (c) => { err += c; });
    child.on('error', () => { clearTimeout(timer); resolve({ code: -1, out: '', err: '' }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, out, err }); });
  });
}

/*
 * A small picture of the video for its tile, and its length for the badge: a
 * JPEG grabbed a little way in, and the duration in seconds. Either can be
 * null, and never an error worth showing anybody: the tile keeps its icon.
 */
async function thumbnail(bins, file, width = 240) {
  const length = await runCapture(bins.ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file], { timeout: 10000 });
  const duration = length.code === 0 && Number.isFinite(parseFloat(length.out)) ? parseFloat(length.out) : null;
  const at = duration ? Math.min(duration * 0.1, 5) : 0;
  const jpeg = await new Promise((resolve) => {
    const args = ['-v', 'error', '-ss', at.toFixed(2), '-i', file, '-frames:v', '1',
      '-vf', `scale=${Math.round(width)}:-2`, '-f', 'image2pipe', '-c:v', 'mjpeg', '-q:v', '6', '-'];
    let child;
    try { child = spawn(bins.ffmpeg, args, { windowsHide: true }); } catch (e) { return resolve(null); }
    const parts = [];
    let size = 0;
    const timer = setTimeout(() => child.kill(), 10000);
    child.stdout.on('data', (b) => { size += b.length; if (size > 2e6) return child.kill(); parts.push(b); });
    child.stderr.on('data', () => {});
    child.on('error', () => { clearTimeout(timer); resolve(null); });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve(code === 0 && size > 0 && size <= 2e6 ? Buffer.concat(parts) : null);
    });
  });
  return { jpeg, duration };
}

/*
 * Why a file could not be read, in a sentence a person can use. ffprobe's own
 * lines carry a demuxer tag and a memory address ("[mov,mp4,... @ 0x1234] moov
 * atom not found"), which change every run and mean nothing to anyone, so none
 * of its words are passed on: only which of a few things it was.
 */
function unreadableSentence(file, ffprobeText) {
  const name = path.basename(file);
  const text = String(ffprobeText || '');
  let size = -1;
  try { size = fs.statSync(file).size; } catch (e) { /* gone or unreadable */ }
  if (size === 0) return say().t('{name} is empty, so there is nothing in it to grade.', { name });
  // "moov atom not found" is said of a text file named .mp4 as well, so it only
  // means cut short when the file really starts like a video: an ftyp box.
  let head = Buffer.alloc(0);
  try {
    const fd = fs.openSync(file, 'r');
    head = Buffer.alloc(12);
    fs.readSync(fd, head, 0, 12, 0);
    fs.closeSync(fd);
  } catch (e) { /* unreadable, so it is not that kind of file */ }
  const startsLikeVideo = head.subarray(4, 8).toString('latin1') === 'ftyp';
  // A photo ffprobe has no decoder for (a HEIC on a build without one) fails as
  // a video with a missing moov, which is not what is wrong with it.
  const brand = head.subarray(8, 12).toString('latin1').trim().toLowerCase();
  const photoBrand = ['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1', 'avif', 'avis'].includes(brand);
  if (startsLikeVideo && (photoBrand || /^\.(heic|heif|avif)$/i.test(path.extname(file))) && /moov atom not found|invalid data|partial file|end of file|truncated/i.test(text)) {
    return say().t('{name} is a still picture, not a video. Just Color grades videos.', { name });
  }
  if (startsLikeVideo && /moov atom not found|partial file|end of file|truncated/i.test(text)) {
    return say().t('{name} looks cut short, as if it was only partly copied or downloaded, so it cannot be read. Try copying it again.', { name });
  }
  if (/permission denied/i.test(text)) return say().t('{name} could not be opened. Check that this app is allowed to read it.', { name });
  if (/no such file/i.test(text)) return say().t('{name} could not be found.', { name });
  if (/invalid data found/i.test(text)) return say().t('{name} is not a video file Just Color can read, or it is damaged.', { name });
  return say().t('{name} could not be read as a video.', { name });
}

/**
 * Measure the picture.
 *
 * signalstats reports the luma range and the average chroma, which between
 * them say how crushed the contrast is and which way the color is leaning.
 * That is the whole basis of the automatic correction: it is derived from the
 * footage in front of it rather than guessed at from what footage is usually
 * like.
 *
 * Four frames rather than one, averaged, because a single frame can land on a
 * cut, a flash or somebody walking through shot. Five seconds in rather than
 * at the top, because the first second of a clip is very often a hand coming
 * off the camera.
 *
 * Needs ffmpeg rather than ffprobe: it is a filter graph measurement, and
 * ffprobe cannot run one. Never throws. A measurement that could not be taken
 * comes back empty, and the automatic correction has a sensible answer for
 * that case.
 *
 * `lut` is the conversion LUT the export will use, and passing it matters more
 * than it looks. The whole point of measuring is to derive a correction from
 * it, and the LUT runs before that correction, so measuring the file as it
 * sits on disk measures a picture that will not exist by the time the
 * correction is applied. Log footage is flat, dark and almost colorless; a
 * correction fitted to that and then applied after a LUT has already opened it
 * out is a second full stretch of an already stretched picture. So the same
 * lut3d stage the export runs is put in front of signalstats here, and what
 * comes back describes the picture a person will actually be looking at.
 */
async function probeStats(ffmpeg, file, at = 5, lut = null) {
  const graph = lut
    ? `lut3d=file=${escapeFilterValue(lut)},signalstats,metadata=print`
    : 'signalstats,metadata=print';
  const { err } = await runCapture(ffmpeg, [
    '-ss', String(at), '-i', file,
    '-vf', graph, '-frames:v', '4', '-f', 'null', '-',
  ]);

  const grab = (key) => {
    const all = [...String(err).matchAll(new RegExp(`lavfi\\.signalstats\\.${key}=([0-9.]+)`, 'g'))]
      .map((m) => Number(m[1]))
      .filter((n) => Number.isFinite(n));
    return all.length ? all.reduce((a, b) => a + b, 0) / all.length : null;
  };

  return {
    ymin: grab('YMIN'),
    ylow: grab('YLOW'),
    yavg: grab('YAVG'),
    yhigh: grab('YHIGH'),
    ymax: grab('YMAX'),
    uavg: grab('UAVG'),
    vavg: grab('VAVG'),
    satavg: grab('SATAVG'),
  };
}

/*
 * The greys of one moment, for the colour cast: the same four frames, small,
 * as RGB (after the LUT when there is one, and converted the way the grade's own
 * RGB filters convert them), handed to plan.neutralColour. Sampled rather than
 * averaged down (neighbor), so that no pixel is a mix of two colours that
 * happens to look grey. Null when nothing could be read.
 */
async function probeNeutral(ffmpeg, file, at = 5, lut = null) {
  const graph = [...(lut ? [`lut3d=file=${escapeFilterValue(lut)}`] : []), 'scale=192:108:flags=neighbor', 'format=rgb24'].join(',');
  const parts = await new Promise((resolve) => {
    const child = spawn(ffmpeg, ['-v', 'error', '-ss', String(at), '-i', file, '-an', '-vf', graph,
      '-frames:v', '4', '-f', 'rawvideo', 'pipe:1'], { windowsHide: true });
    const got = [];
    child.stdout.on('data', (b) => got.push(b));
    child.stderr.on('data', () => {});
    child.on('error', () => resolve([]));
    child.on('close', () => resolve(got));
  });
  return plan.neutralColour(Buffer.concat(parts));
}

/*
 * Measure the video once.
 *
 * `bins` is the ffprobe path, or { ffprobe, ffmpeg } when the caller can also
 * supply ffmpeg. Given ffprobe alone the picture statistics come back null and
 * the automatic correction falls back to its gentle default, which is stated
 * in validate() rather than left to be discovered.
 *
 * `opts.lut` is the conversion LUT the export will apply, and it is handed
 * straight to probeStats so the measurement describes the converted picture
 * rather than the log one. See there for why that is the difference between an
 * automatic grade that helps and one that fights the LUT.
 */
async function probe(bins, file, opts = {}) {
  const ffprobe = typeof bins === 'string' ? bins : bins.ffprobe;
  const ffmpeg = typeof bins === 'string' ? null : bins.ffmpeg;

  const { code, out, err } = await runCapture(ffprobe, [
    '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file,
  ]);
  if (code !== 0) throw new Error(unreadableSentence(file, err));

  const info = JSON.parse(out);
  const streams = info.streams || [];
  const name = path.basename(file);
  const audio = streams.find((s) => s.codec_type === 'audio');
  const pictures = streams.filter((s) => s.codec_type === 'video');
  // Cover art on a song is a video stream as far as ffprobe is concerned, and
  // it is the song's, not a picture to grade.
  const moving = pictures.filter((s) => !(s.disposition && s.disposition.attached_pic));
  const video = moving[0];
  if (!video) {
    if (pictures.length) throw new Error(say().t('{name} is a sound file with a cover picture, not a video. Just Color grades videos.', { name }));
    if (audio) throw new Error(say().t('{name} is a sound file, not a video. Just Color grades videos.', { name }));
    throw new Error(say().t('There is no picture in {name}', { name }));
  }
  // ffprobe reads a photo as a one frame video, so without this a JPEG went on
  // to an encode that ended in ffmpeg's own lines, or for a broken one in
  // "Conversion failed!". The image demuxers are image2 and the *_pipe ones.
  // The rest arrive under a video demuxer's name: a GIF or an APNG under its
  // own, a HEIC or AVIF photo as a mov family file with a still brand, and
  // anything else that holds a single frame.
  const container = String((info.format && info.format.format_name) || '');
  const brand = String((info.format && info.format.tags && info.format.tags.major_brand) || '').trim().toLowerCase();
  const stillBrand = ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1', 'avif'].includes(brand);
  const oneFrame = Number(video.nb_frames) === 1;
  // A GIF or an APNG that moves is a video and is graded like one; only one
  // that holds a single frame is a picture. Their frame counts are not always
  // in the header (an APNG's never is, and a one frame APNG is read as a PNG
  // picture anyway), so for a GIF with none given the length decides.
  const animatedKind = /^gif$|^apng$/.test(container);
  const frames = Number(video.nb_frames);
  const shown = Number(info.format && info.format.duration) || Number(video.duration) || 0;
  const singleFrame = animatedKind && (frames === 1 || (!(frames > 1) && container === 'gif' && !(shown > 0.15)));
  if (/^image2(pipe)?$|_pipe$/.test(container) || singleFrame || stillBrand || oneFrame) {
    throw new Error(say().t('{name} is a still picture, not a video. Just Color grades videos.', { name }));
  }

  const [rateNum, rateDen] = String(video.r_frame_rate || '30/1').split('/').map(Number);
  const fps = rateDen ? rateNum / rateDen : 30;

  // A phone holds the camera one way and records a note to turn the picture,
  // which ffmpeg obeys, so the file that comes out has the sides swapped. The
  // size said anywhere is the shown one.
  let turn = Number(video.tags && video.tags.rotate) || 0;
  for (const side of video.side_data_list || []) {
    if (side && side.rotation != null && Number.isFinite(Number(side.rotation))) turn = Number(side.rotation);
  }
  const sideways = Math.abs(Math.round(turn / 90)) % 2 === 1;
  const codedW = Number(video.width) || 0;
  const codedH = Number(video.height) || 0;

  const measurements = {
    width: sideways ? codedH : codedW,
    height: sideways ? codedW : codedH,
    duration: Number(info.format && info.format.duration) || 0,
    fps: Number.isFinite(fps) && fps > 0 ? fps : 30,
    hasAudio: Boolean(audio),
    // Bits a second of the picture, or of the whole file when the picture does
    // not say; 0 when neither does. What the grain size ceiling is a multiple of.
    bitrate: Number(video.bit_rate) > 0 ? Number(video.bit_rate) : (Number(info.format && info.format.bit_rate) > 0 ? Number(info.format.bit_rate) : 0),
    frames: Number(video.nb_frames) > 0 ? Number(video.nb_frames) : 0,
    stats: null,
  };
  if (ffmpeg) {
    const lut = opts.lut || null;
    // Several moments spread through the clip, and the fit is the median of
    // them. One moment can be a fade, a title card, noisy camera black or a
    // hand coming off the lens, and used to become the grade for the whole
    // video; the median of five cannot be led by one or two of them, and when
    // they disagree widely plan.combineMoments says so and nothing is fitted.
    // A file with no duration in its header cannot be placed in thirds, so it
    // is sampled blind at a few fixed offsets, the ones past its end simply
    // coming back empty.
    const knownLength = measurements.duration > 0;
    const d = measurements.duration;
    const spots = knownLength
      ? (d < 2 ? [0.2, 0.5, 0.8] : [0.1, 0.3, 0.5, 0.7, 0.9]).map((f) => d * f)
      : [0, 1, 2, 4, 8];
    const moments = [];
    for (const at of spots) {
      moments.push({ ...await probeStats(ffmpeg, file, at, lut), neutral: await probeNeutral(ffmpeg, file, at, lut) });
    }
    measurements.stats = plan.combineMoments(moments, { knownLength });
  }
  return measurements;
}

/*
 * Refuse a LUT ffmpeg cannot use, in one line, before anything is graded.
 *
 * probeStats never throws, so a broken .cube shows up only as a measurement
 * that came back empty. That says nothing by itself, so the same frames are
 * measured again without the LUT: if they measure fine, the LUT is what ffmpeg
 * could not read, and the export would fail on it too, much later and in
 * ffmpeg's own words. The command line and the window both call this, so a
 * bad LUT is named the same way in both, and at the moment it is chosen.
 */
async function checkLut(ffmpeg, file, measurements, lut) {
  if (!lut || !ffmpeg) return;
  const stats = measurements && measurements.stats;
  if (stats && stats.ylow != null) return;
  const duration = Number(measurements && measurements.duration) || 0;
  const bare = await probeStats(ffmpeg, file, Math.min(5, duration / 2));
  if (bare.ylow != null) throw new Error(say().t('ffmpeg could not read the LUT {lut}. Check it is a 3D .cube file.', { lut }));
}

// ---------- exporting ----------

function run(bin, args, { onProgress, durationSec, ctl } = {}) {
  return new Promise((resolve, reject) => {
    // A cancel can land before there is a child to kill (during the probe, or
    // between the copy attempt and the aac retry). Without this the encode
    // would start anyway and run to the end after the person said stop.
    if (ctl && ctl.cancelled) {
      return reject(cancelledError());
    }
    const child = spawn(bin, args, { windowsHide: true });
    if (ctl) ctl.child = child;
    let stderr = '';

    if (child.stdout) {
      child.stdout.on('data', (chunk) => {
        if (!onProgress || !durationSec) return;
        // -progress emits key=value lines, which beats scraping the banner.
        for (const line of String(chunk).split('\n')) {
          const m = /^out_time_us=(\d+)/.exec(line.trim());
          if (m) onProgress(Math.max(0, Math.min(1, Number(m[1]) / 1e6 / durationSec)));
        }
      });
    }

    // Keep the tail only. A failing ffmpeg says why in the last few lines and a
    // working one can produce megabytes we would otherwise hold in memory.
    if (child.stderr) child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000); });

    child.on('error', reject);
    child.on('close', (code) => {
      if (ctl) ctl.child = null;
      if (ctl && ctl.cancelled) return reject(cancelledError());
      if (code !== 0) {
        const why = stderr.trim().split('\n').filter(Boolean).slice(-3).join('\n');
        return reject(Object.assign(new Error(why || say().t('ffmpeg exited with {code}', { code })), { code, stderr }));
      }
      resolve();
    });
  });
}

/*
 * Did ffmpeg say the container would not hold the sound it was told to copy?
 * Its words for that are "codec not currently supported in container", "Could
 * not find tag for codec" and "Tag ... incompatible with output codec id". A
 * full disk, a filter it cannot build or a LUT it cannot read say other things
 * and are not cured by encoding the sound again.
 */
function soundRefused(err) {
  const text = String((err && (err.stderr || err.message)) || '');
  return /not currently supported in container|Could not find tag for codec|incompatible with output codec/i.test(text);
}

// ffprobe sits beside ffmpeg, under the same kind of name.
function siblingProbe(ffmpegPath) {
  const base = path.basename(String(ffmpegPath));
  if (!/ffmpeg/i.test(base)) return null;
  const dir = path.dirname(String(ffmpegPath));
  const name = base.replace(/ffmpeg/i, 'ffprobe');
  return dir === '.' && !/[\\/]/.test(String(ffmpegPath)) ? name : path.join(dir, name);
}

/*
 * What came out, looked at before it is called done. ffmpeg exits 0 on a source
 * whose header is whole and whose data stops, and writes what there was: a
 * short file, or none. So the part file is read back, and it has to hold a
 * picture, the sound when there should be some, and about as much time as the
 * original claimed. Skipped, not failed, when there is no ffprobe to ask.
 * Returns a sentence when the length could not be checked, otherwise null.
 */
async function checkWritten(ffprobe, file, measurements, job, opts) {
  if (!ffprobe) return;
  const { code, out } = await runCapture(ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]);
  if (code === -1) return;
  let info = null;
  try { info = JSON.parse(out); } catch (e) { /* handled below */ }
  const streams = (info && info.streams) || [];
  if (code !== 0 || !streams.some((s) => s.codec_type === 'video')) {
    throw new Error(say().t('The graded video came out incomplete, so it was not kept. The original may be cut short, as if only partly copied or downloaded.'));
  }
  const wantSound = measurements.hasAudio !== false && opts.audio !== 'none';
  if (wantSound && !streams.some((s) => s.codec_type === 'audio')) {
    throw new Error(say().t('The graded video came out without its sound, so it was not kept.'));
  }
  const expected = Number(measurements.duration) || 0;
  const got = Number(info.format && info.format.duration) || 0;
  if (!(expected > 0)) {
    // No length in the original, so the length cannot be compared. The frames
    // can, when the original said how many it holds; with neither, the check
    // is skipped and the caller is told.
    const wantFrames = Number(measurements.frames) || 0;
    const v = streams.find((s) => s.codec_type === 'video');
    const gotFrames = Number(v && v.nb_frames) || 0;
    if (wantFrames > 0 && gotFrames > 0) {
      if (gotFrames < wantFrames - Math.max(2, wantFrames * 0.05)) {
        throw new Error(say().t('The graded video has {got} frames and the original has {want}, so it was not kept. The original may be cut short, as if only partly copied or downloaded.', { got: gotFrames, want: wantFrames }));
      }
      return null;
    }
    return say().t('The original does not say how long it is, so the finished video could not be checked for being complete. Play it through once.');
  }
  if (expected > 0 && got < expected - Math.max(1, expected * 0.05)) {
    throw new Error(say().t('The graded video is {got} seconds long and the original is {want}, so it was not kept. The original may be cut short, as if only partly copied or downloaded.', { got: got.toFixed(1), want: expected.toFixed(1) }));
  }
}

/**
 * Grade the video.
 *
 * opts.out is where it goes. Two safety rules apply here and are deliberately
 * not delegated: the never overwrite guarantee is worth more than the cost of
 * checking it twice, and a check that only happens in plan.js stops happening
 * the day something calls the engine directly.
 *
 *   1. The destination is put to plan.isSafeOutput before anything is spawned.
 *      Neither the video nor the LUT is ever the destination.
 *   2. ffmpeg writes to a temp name beside the destination, which is then
 *      renamed into place. Cancelling or crashing halfway leaves a part file,
 *      never a truncated video sitting where a finished one used to be. If the
 *      destination appears in the meantime the rename is abandoned rather than
 *      forced.
 *
 * The temp file sits in the destination folder rather than the system temp
 * folder on purpose: rename is only atomic within one filesystem, and moving a
 * finished video across volumes is both slow and interruptible, which is the
 * exact thing being avoided.
 */
async function render(ffmpegPath, job = {}, measurements = {}, opts = {}, onProgress = () => {}) {
  const out = opts.out;
  if (!out) throw new Error(say().t('Nowhere to save to'));
  const videoPath = job.videoPath || job.video;
  if (!videoPath) throw new Error(say().t('There is no video to grade'));

  const problems = plan.validate(job, measurements).filter((p) => p.level === 'error');
  if (problems.length) throw new Error(problems[0].message);

  /*
   * Everything this job reads, so that none of it can be written over. That is
   * the video, and it is also the LUT: plan.inputPaths knows what a job reads
   * and this asks it rather than keeping a second list that can fall behind.
   */
  const sources = [videoPath, ...plan.inputPaths(job), ...(job.sources || [])].filter(Boolean);
  if (!plan.isSafeOutput(out, sources)) {
    throw new Error(say().t('That would write over one of the files this is reading'));
  }
  if (fs.existsSync(out)) throw new Error(say().t('There is already a file there'));

  // ffmpeg picks the container from the name it writes to, so the name is what
  // decides it. A name that says none of the three is refused rather than
  // written as MP4 data under a name nothing opens, and one that names another
  // than the chosen format is written as the name says and reported as such.
  const ext = path.extname(out).toLowerCase();
  const written = Object.keys(plan.OUTPUT_FORMATS).find((f) => plan.OUTPUT_FORMATS[f].ext === ext);
  if (!written) {
    const all = Object.keys(plan.OUTPUT_FORMATS).map((f) => plan.OUTPUT_FORMATS[f].ext);
    throw new Error(say().t('The name {name} has to end in {extensions}, which is how the kind of file is chosen.', { name: path.basename(out), extensions: `${all.slice(0, -1).join(', ')} or ${all[all.length - 1]}` }));
  }

  const ctl = opts.ctl || control();
  const dir = path.dirname(out);
  const tmp = path.join(dir, `.justcolor-${process.pid}-${Date.now()}.part${ext}`);
  let soundReencoded = false;
  let lengthNote = null;

  try {
    let oldTiming = false;
    const attempt = async (audio) => {
      const once = () => {
        const { args, durationSec } = buildRender(job, measurements, { ...opts, audio, oldTiming });
        return run(ffmpegPath, [...args, tmp], {
          durationSec,
          ctl,
          onProgress: (v) => onProgress({ stage: say().t('Grading'), progress: v }),
        });
      };
      try {
        await once();
      } catch (err) {
        if (err.cancelled || ctl.cancelled || oldTiming || !timingRefused(err)) throw err;
        oldTiming = true;
        await once();
      }
    };

    const wanted = opts.audio || DEFAULTS.audio;
    try {
      await attempt(wanted);
    } catch (err) {
      // Copying the sound across is the right thing to try first and the wrong
      // thing to insist on: an mp4 cannot hold every codec a camera might have
      // recorded. One retry, re-encoding to aac, and only when copying was
      // what was asked for, the run was not cancelled and ffmpeg said it was
      // the sound the container would not take. Any other failure is reported
      // as it is: a second full encode would only repeat it.
      if (err.cancelled || ctl.cancelled || wanted !== 'copy' || !soundRefused(err)) throw err;
      try { fs.unlinkSync(tmp); } catch (e) { /* the first try wrote nothing */ }
      await attempt('aac');
      soundReencoded = true;
    }
    // ffmpeg may have finished between the stop and its being heard: a stop
    // said before the file was saved is honoured, however late it lands.
    if (ctl.cancelled) throw cancelledError();
    lengthNote = await checkWritten(opts.ffprobe || siblingProbe(ffmpegPath), tmp, measurements, job, opts);
    if (ctl.cancelled) throw cancelledError();
  } catch (err) {
    // A failed or cancelled encode leaves a part file worth nothing, and it is
    // the only thing this function ever deletes.
    try { fs.unlinkSync(tmp); } catch (e) { /* already gone, or never written */ }
    throw err;
  }

  /*
   * Last look before the move.
   *
   * If something else claimed the name while ffmpeg was working, stop. The
   * finished video is right there in the temp file and can be moved by hand;
   * whatever appeared at the destination may be the only copy of itself. So
   * the part file is deliberately left in place here rather than cleaned up,
   * and the message says where it is.
   */
  if (fs.existsSync(out)) {
    throw Object.assign(
      new Error(say().t('Something else wrote to {name} while this was running, so it was left alone. Your video is at {where}', { name: path.basename(out), where: tmp })),
      { partial: tmp },
    );
  }
  try {
    fs.renameSync(tmp, out);
  } catch (err) {
    // Windows refuses the rename while a virus scanner or a player still has
    // the new file open. The encode is finished, so say where it is rather
    // than leave a raw EPERM and a stray part file nobody can find.
    throw Object.assign(
      new Error(say().t('The video finished but could not be moved to {name} ({reason}). It is at {where}', { name: path.basename(out), reason: err.code || err.message, where: tmp })),
      { partial: tmp },
    );
  }

  onProgress({ stage: say().t('Done'), progress: 1 });
  return { path: out, format: written, soundReencoded, ...(lengthNote ? { note: lengthNote } : {}) };
}

module.exports = {
  DEFAULTS,
  AUDIO_MODES,
  escapeFilterValue,
  buildGradeFilters,
  buildLookFilters,
  gradeFor,
  buildRender,
  listLuts,
  readLut,
  probeStats,
  probe,
  thumbnail,
  checkLut,
  soundRefused,
  render,
  control,
};
