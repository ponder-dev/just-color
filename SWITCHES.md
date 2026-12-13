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
| `fully` (default) | Works the white balance against the stretch the way `autoCorrection` does, grey world with green held, and neutralises a clear cast. A mild warmth is left alone (see the thresholds). |
| `gently` | Today's behaviour, untouched: temperature from the raw deviations. |

Why `fully` is the default: measured on generated clips (see the test), the
gentle grade leaves a cast the same size or bigger once the levels stretch has
run (the stretch multiplies a cast by the same factor it multiplies contrast
by). Fully takes a strong orange from a red to blue ratio of 1.77 to 1.35 and
a strong blue from 1.69 to 1.32, against 1.96 and 1.91 gently, and stops
there only because the temperature slider runs out of travel.

The threshold, `plan.CAST_FLOOR` 1.2 and `plan.CAST_FULL` 1.4 (the red to blue
ratio of the average colour, as recorded): under the floor nothing is
corrected, over the top all of it, and a rising share between so there is no
cliff. Chosen from the generated clips: a gentle golden hour reads 1.19, a mild
warm 1.08, a neutral picture 1.02 and a flat grey frame 1.02, a moderate
warmth (red to blue 1.3) 1.30, a strong orange 1.77, a strong blue 1.69.

How to flip it:
- Command line: `--cast fully|gently`.
- Window: "How strongly to correct colour" (Fully / Gently), kept between runs.
- Default for both: `castStrength` in `src/switches.js`.
- Thresholds: `CAST_FLOOR`, `CAST_FULL` in `src/plan.js`.

Tests: `test/switches.test.cjs` (the arithmetic of both sides; four generated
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
