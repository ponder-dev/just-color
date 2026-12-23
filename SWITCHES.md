# Just Color: the open choices, as switches

Each question below was open when the tool was built. Each is built to the
default named here and left switchable, so a person walking the tool can flip
it without new code. Two are a flag on the command line and a setting in the
window; one is a constant. The constants are in `src/switches.js` (read by
plan, engine, the command line, main and the window).

## 1. How strongly the automatic grade corrects a colour cast

The question: how much of the estimated colour of the light should Fit to this
footage (and `--auto`) take out?

The estimate reads the whole picture with three published methods
(shades-of-grey, grey-edge and the bright and dark colours method of Cheng,
Prasad and Brown). It corrects less when they disagree and leaves a picture
that is already balanced alone.

| Option | What it does |
| --- | --- |
| `gently` (default) | About half of the estimate, on the temperature and tint sliders. A picture of one material, such as dry grass or a sunset, is moved far less when the estimate is wrong about it. |
| `fully` | The whole estimate. A very strong cast is corrected only as far as the sliders reach. |

How to flip it:
- Command line: `--cast gently|fully`.
- Window: "How strongly to correct colour" (Gently / Fully), kept between runs.
- Default for both: `castStrength` in `src/switches.js`.

Tests: `test/switches.test.cjs` (the sliders follow the estimate at the chosen
strength, and `--cast` on the command line); `test/switches-window.test.cjs`
(the select, its words, the stored choice, and Fit following the estimate).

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
