# Just Color: the open choices, as switches

Each question below was open when the tool was built. Each is built to the
default named here and left switchable, so a person walking the tool can flip
it without new code. Two are a flag on the command line and a setting in the
window; one is a constant. The constants are in `src/switches.js` (read by
plan, engine, the command line, main and the window).

## 1. How strongly the automatic grade corrects a colour cast

The question: Fit to this footage (and `--auto`) used to move a cast only a
quarter of the way it needed to go, so it never really fixed one. Should it
neutralise it, and should it touch a warmth that was meant?

| Option | What it does |
| --- | --- |
| `fully` (default) | Reads the cast off the picture's greys and takes it out, against the stretch, with temperature (red against blue) and tint (green). A mild warmth is left alone, and so is a picture with next to no grey (see below). |
| `gently` | The earlier behaviour, untouched: temperature from the raw deviations. |

Why `fully` is the default: measured on generated clips (see the test), the
gentle grade leaves a cast the same size or bigger once the levels stretch has
run (the stretch multiplies a cast by the same factor it multiplies contrast
by). Fully takes a strong orange from 1.75 (strongest over weakest channel of
the average colour) to 1.32 and a strong blue from 1.70 to 1.22, against 1.89
and 1.76 gently, and stops there only because the sliders run out of travel.

Only greys are read, because a light or a camera that is off tints what should
be grey, while a lawn, the sea or a sunset sky is its own colour. A pixel
counts fully up to a saturation of 0.25, less and less up to 0.48 (where the
greys under a strong cast still are), and not at all above, nor when it is near
black or clipped. Under 4 percent of the picture grey (`plan.GREY_MIN`),
nothing is corrected; from 8 percent (`plan.GREY_FULL`), all of it, and a
rising share between.

The other thresholds are the same ratio, of the greys, as recorded. An orange
cast is left alone under `plan.CAST_FLOOR` 1.2 and corrected fully from
`plan.CAST_FULL` 1.4. A blue, green or magenta one is corrected from
`plan.COOL_FLOOR` 1.04 and fully from `plan.COOL_FULL` 1.1, because it is a
fault of the light or the camera rather than a mood. Between the two hues both
thresholds slide with the hue, so no small change of colour makes a jump.

One colour is not a cast either, however grey its pixels look: a pale sky has
saturation low enough to count. What only a cast does is tint what is grey at
every brightness alike, so the greys are read in three bands of the picture's
brightness range. One band alone moves nothing, two move either slider by at
most 33 (`CAST_UNSURE_SLIDER`), and only three open the sliders' whole travel.
When a clearly coloured picture is left alone this way, the window and the
command line say that it looks like mostly one colour.

A pale sky with strong texture running from dark to bright reads the same as a
tinted grey picture, and can still be moved by up to that 33. `--cast gently`
or the sliders are the way out.

How to flip it:
- Command line: `--cast fully|gently`.
- Window: "How strongly to correct colour" (Fully / Gently), kept between runs.
- Default for both: `castStrength` in `src/switches.js`.
- Thresholds: `CAST_FLOOR`, `CAST_FULL`, `COOL_FLOOR`, `COOL_FULL`, `GREY_MIN`,
  `GREY_FULL`, `BAND_SPAN`, `BAND_OF_GREYS`, `BAND_OF_PICTURE`,
  `CAST_UNSURE_SLIDER` in `src/plan.js`.

Tests: `test/switches.test.cjs` (the arithmetic of both sides; generated
clips graded and measured both ways; `--cast` on the command line);
`test/switches-window.test.cjs` (the select, its words, the stored choice, and
Fit giving -100 fully and -22 gently on an orange clip); the existing
`plan.test.cjs` and `engine.test.cjs` pin the gentle numbers.

## 2. How big the film grain look may write

The question: grain is noise and h264 at crf 18 spends bits on noise, so it
wrote about 16 times the source (56 MB from a 3.8 MB clip). Cap it?

| Option | What it does |
| --- | --- |
| `capped` (default) | `-maxrate` over the crf, at 3 times the source bitrate with a floor of 4 Mbps, and the most the file can come to is said before writing (stderr, `maxBytes` in the result, a line under Film look in the window). |
| `full` | No cap: today's behaviour. |

Why `capped`: on a 3 Mbps 720p clip a 9 Mbps cap wrote 11 MB against 56 MB,
and the picture differed from the uncapped one by the same amount (PSNR about
35.5 dB) at 6, 9 and 12 Mbps, so the cap loses nothing that was not noise. The
VHS look is not capped: its soft focus follows its noise and it wrote 1.7 times
the source. Lossless is never capped (it has no bitrate to hold).

How to flip it:
- Command line: `--full-grain`.
- Window: the Film look tab, "Write film grain at full quality", kept between runs.
- Default for both: `grainSize` in `src/switches.js`.
- The multiple and the floor: `GRAIN_CAP` in `src/plan.js`. Which looks are
  held: `capBitrate` on the look in `LOOKS`.

Tests: `test/switches.test.cjs` (the ceiling arithmetic, the ffmpeg arguments
for capped, full, lossless and other looks, a real 720p encode that stays under
what was said and a full one that does not, `--full-grain` and the stderr line);
`test/switches-window.test.cjs` (the size line, the tick, and what main
writes through the window for each side).

## 3. The pixel match between the preview and the export

Not a switch: it is a test. See PLAN.md decision 1 and
`test/pixelmatch.test.cjs`, where the tolerance is two named constants,
`MEAN_LIMIT` and `WORST_LIMIT`, with the comment on how they were chosen.

## 4. The lossless control in the window

The question: `--lossless` was command line only. Offer it in the window?

| Option | What it does |
| --- | --- |
| shown (default) | In the Save tab, labelled with the file size warning, kept between runs. |
| hidden | The control is gone, a stored choice is ignored, and main will not write lossless for the window even if asked. |

How to flip it: `windowLossless` in `src/switches.js`. The command line always
has `--lossless`.

Tests: `test/switches-window.test.cjs` flips the constant in a real window and
in main: shown (control present, warning text, choice kept, a lossless stream
written) and hidden (control gone, stored choice not obeyed, a normal stream
written even when lossless is asked for).
