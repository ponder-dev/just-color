# Third party notices

Just Color is built on other people's work. This file records what it carries,
under what terms, and where to get the original source. The full licence texts
are in the `licenses/` folder and are also readable inside the app under
**Licences and credits** in the footer.

Just Color itself is GPL-3.0-or-later. See `LICENSE`.

Three things are worth saying up front, because they keep this list short. Just
Color has **no npm runtime dependencies at all**: nothing under `node_modules`
ships. It makes **no network calls**, so nothing here is a service, an API or a
model, only code that runs on the machine it was installed on. And **the one
LUT it ships is generated, not bundled**, which is the subject of its own
section below, because a color tool is exactly the kind of program that
usually carries somebody else's file without saying so.

---

## FFmpeg and ffprobe

FFmpeg does all of the actual work. The conversion LUT, every part of the
grade, the film look and the encode are one ffmpeg invocation. `ffprobe`, from
the same project, reads the duration, resolution and frame rate; the levels and
exposure measurements behind the automatic grade come from ffmpeg's own
`signalstats` filter, because that is a filter graph measurement and ffprobe
cannot run one. The colour of the light is estimated from small frames that
ffmpeg decodes.

- Project: <https://ffmpeg.org>, source at <https://github.com/FFmpeg/FFmpeg>
- FFmpeg's own core is **LGPL v2.1 or later**, with some files under MIT, X11
  or BSD terms. Full text: `licenses/ffmpeg-license.txt`, with the LGPL itself
  in `licenses/lgpl-2.1.txt`.
- Every build bundled here is configured with `--enable-gpl`, which pulls in
  the GPL-licensed parts, including x264, and moves the whole binary to the
  GPL. Builds that also carry `--enable-version3` are **GPL v3 or later**;
  builds without it are **GPL v2 or later**. Both texts ship:
  `licenses/gpl-3.0.txt` and `licenses/gpl-2.0.txt`.

**The bundled binaries are not built here and are not modified.** They are
published builds, taken exactly as the publisher shipped them. The publishers
differ per platform, and so do their configure lines, so the effective licence
is stated per build rather than once for all of them:

| Platform and arch | Publisher | Licence, from the configure line |
| --- | --- | --- |
| macOS x86_64 | [evermeet.cx/ffmpeg](https://evermeet.cx/ffmpeg/) | `--enable-gpl --enable-version3`, so **GPL v3 or later** |
| macOS arm64 | [osxexperts.net](https://www.osxexperts.net) | `--enable-gpl`, no `--enable-version3`, so **GPL v2 or later** |
| Windows x86_64 | [BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds) (the `win64-gpl` build) | `--enable-gpl --enable-version3`, so **GPL v3 or later** |
| Linux x86_64 | [johnvansickle.com/ffmpeg](https://johnvansickle.com/ffmpeg/) (static) | `--enable-gpl --enable-version3`, so **GPL v3 or later** |

Those readings were taken from the builds those four sources served in August
2026. Publishers change their configure lines, so the copy on your machine is
the authoritative answer for your copy:

```sh
# macOS, from inside the installed app
"/Applications/Just Color.app/Contents/Resources/ffmpeg/ffmpeg-darwin-arm64" -version

# from a checkout
./vendor/ffmpeg/ffmpeg-darwin-arm64 -version
```

`scripts/kit/fetch-ffmpeg.mjs` is what downloads them, and it is the complete
record of where they came from. It fetches every build, on every platform, from
unchanged copies of the publishers' files kept in this project's own releases
(github.com/ponder-dev/ffmpeg-builds), refuses any file whose SHA-256 is not
the one written in the script, and prints the licence it read out of each
binary as it installs it.

**On the command line, ffmpeg may not be bundled at all.** `src/binaries.cjs`
takes a bundled binary if one is sitting beside it and otherwise uses whatever
`ffmpeg` and `ffprobe` are on your PATH. When it uses your system's build, the
terms that apply are that build's, not anything shipped here. The desktop app
always carries its own copy, because someone downloading a finished app should
not then be told to go and install a video encoder.

### The nonfree check

`scripts/kit/fetch-ffmpeg.mjs` refuses any build configured `--enable-nonfree`, or
any build carrying the string `nonfree and unredistributable` that such a build
prints about itself. A nonfree build combines FFmpeg with code whose terms
cannot be combined with the GPL, and the result may not be redistributed by
anybody, whatever licence the application around it uses.

This check exists because it caught a real one. The private app Just Color was
carved out of shipped an Apple Silicon ffmpeg built `--enable-nonfree` for its
entire life. The binary announced itself as "nonfree and unredistributable" to
anyone who ran `-version`, and nobody ever did. The check now runs on every
fetch and on every binary already present, so a build that cannot be shipped
cannot quietly become the one that ships. The same run also insists on
`--enable-gpl`, and on `libx264` in ffmpeg, since the app cannot export without
it.

## x264

The H.264 encoder. Every video Just Color writes comes out of it.

- Project: <https://www.videolan.org/developers/x264.html>
- **Licence: GNU GPL v2 or later.** Full text: `licenses/gpl-2.0.txt`
- Compiled into the FFmpeg builds above, unmodified. It is the reason those
  builds are GPL rather than LGPL.

## x265

The H.265 encoder, compiled into the same builds. Just Color does not
currently encode H.265, but the binaries carry it, so it is listed.

- Project: <https://www.videolan.org/developers/x265.html>
- **Licence: GNU GPL v2 or later.** Full text: `licenses/gpl-2.0.txt`

## Everything else inside FFmpeg

These builds also carry libaom, libvpx, libopus, libvorbis, libmp3lame,
libwebp, libass, libfreetype, dav1d, libtheora, libzimg and several dozen more,
each under its own terms, mostly BSD, LGPL or MIT. They are not listed
individually here because the list belongs to the build rather than to this
app, and it changes when the build does. Which of them ends up in your copy is
not something this project decides, and `ffmpeg -version` prints the exact
configuration of the binary you have.

## Electron, Chromium and Node.js

The application shell: Chromium draws the window, Node handles the files.
Chromium is also what draws the live preview, which is a WebGL2 fragment shader
sampling the video, so this is doing more work here than in a tool with a
static interface. None of it changes what is bundled or under what terms.

- Project: <https://www.electronjs.org>, source at
  <https://github.com/electron/electron>
- **Licence: MIT.** Full text: `licenses/electron-mit.txt`
- Electron is a devDependency here, because no source file in this repo needs
  it at runtime, but electron-builder packs the Electron runtime into the
  desktop app, so it is genuinely bundled and belongs in this list.
- Electron carries Chromium and Node.js, which are themselves hundreds of
  components under their own terms. Their combined licence text ships inside
  the packaged app as `LICENSES.chromium.html`, put there by Electron rather
  than by us, and it is far too large to reproduce here.
- The command line does not use Electron at all.

---

## The built-in LUT, which is generated rather than bundled

`luts/slog3-sgamut3cine-to-rec709.cube` is not a third-party asset and is not
listed above, because nobody else made it. It is written by
`scripts/make-lut.mjs`, in this repository, from published definitions:

- **The S-Log3 transfer function**, from Sony's published technical description
  of the curve, reproduced in the script with the constants as published.
- **The S-Gamut3.Cine and Rec.709 primaries**, from Sony's published
  chromaticities and from ITU-R BT.709. The matrix between the two spaces is
  **not copied from anywhere**: it is solved from those chromaticities in the
  script, by the standard route through CIE XYZ, and printed when the script
  runs so it can be checked against any published copy. The same code, run on
  the Rec.709 primaries alone, reproduces the published BT.709 matrix to six
  decimal places, which is what makes the derivation checkable rather than
  merely stated.
- **A tone map**, which is the one part that is a choice rather than a
  standard: the filmic curve from Hable's 2010 presentation on the lighting in
  Uncharted 2, with its published constants. Two parameters are solved rather
  than picked, and both are explained in the script.

This section exists because the private app Just Color was carved out of
shipped a `.cube` as a built-in with **no generator anywhere in it**. An audit
established it was not a Sony file, which is the good answer as far as
licensing goes, but its origin was an assertion rather than something anybody
could check, and the house rule is not to commit third-party assets of unclear
provenance to a public repository. That file was not brought across, and no
part of it was traced, sampled or interpolated to make this one.

A published mathematical definition is not copyrightable, and neither is the
output of running one. The script is GPL-3.0-or-later along with everything
else here.

**Any other LUT is yours.** Choosing a `.cube` in the app reads that file and
nothing else. It is not copied, not modified, not written to, and not shipped
anywhere: it stays exactly where you left it, and its terms are between you and
whoever wrote it.

## What is not here

No fonts are bundled: the interface uses the system UI font. No models, no
sounds, no icon sets, no analytics, no crash reporter, no update checker. **No
third-party LUTs**, and none will be added: a LUT library is exactly the kind
of thing that accumulates files whose origin nobody wrote down. If any of that
changes, this file changes with it in the same commit.

---

## Meeting the GPL terms

FFmpeg as shipped here is GPL, v3 or later on three platforms and v2 or later
on Apple Silicon. Distributing it inside an application carries obligations, and
Just Color meets them like this:

0. **Compatibility.** Just Color is GPL-3.0-or-later. GPL v2-or-later code can
   be combined with it, since "or later" permits v3, so there is no combination
   problem to solve in either direction.
1. **Notice.** This file, and the credits screen inside the app, name every
   bundled component, its licence and whether it was modified. Nothing was
   modified.
2. **Licence texts.** Shipped in full, in `licenses/`, in the packaged app, and
   readable from the footer without leaving the app. GPL v3, GPL v2 and LGPL
   v2.1 are all present, because all three are needed to cover what is here.
3. **Source.** Linked above, for every component. The FFmpeg binaries are
   published builds used as-is, so the upstream source at
   <https://github.com/FFmpeg/FFmpeg> is the complete corresponding source for
   them. Just Color's own source is the repository this file is in:
   <https://github.com/ponder-dev/just-color>.
4. **Replacing them.** The binaries live in `vendor/ffmpeg` in a checkout, and
   beside the app in `Resources/ffmpeg` once packaged. They are found by name at
   runtime and spawned as separate processes: nothing is statically linked into
   the app and nothing is patched. Drop your own GPL build in under the same
   filename and the app uses it instead. The built-in LUT sits beside them in
   `Resources/luts` for the same reason, since a file inside an asar cannot be
   read by a child process, and it can be replaced the same way.
5. **Provenance.** `scripts/kit/fetch-ffmpeg.mjs` records exactly where each binary
   came from, pins the one publisher that offers a hash, and checks every
   binary's own report of how it was built before allowing it to stay.
   `scripts/make-lut.mjs` is the equivalent record for the one asset that was
   not downloaded at all, and `test/lut.test.cjs` checks the file that ships
   rather than the code that wrote it.

If you would rather have the source on a disk than a link, ask and it will be
sent.

## A note on H.264 patents

H.264 is covered by patents in some countries. Just Color encodes H.264 with
x264, an independent open source encoder, and the licences above cover the
copyright in that software and nothing else. Patent licensing is a separate
matter from the software licence. If you are redistributing Just Color
commercially or at scale, take your own advice on what that means where you
operate.
