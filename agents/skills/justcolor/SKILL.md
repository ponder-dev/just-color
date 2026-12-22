---
name: justcolor
description: "Grade a video or convert its color with Just Color (`justcolor`), PonderDev's free command line and app. Use when the user wants a video to look right or look different: fix footage that's too dark, washed out, too blue or too yellow, warm it up, take the color out, convert flat log footage (Sony S-Log3) to normal color with a LUT or their own .cube file, or give it a VHS or film grain look: \"this clip looks flat\", \"auto-correct the color\", \"apply this LUT\", \"make it warmer\", \"black and white-ish\", \"give it a VHS look\". Runs entirely on the user's machine. Covers checking it's installed, building the command, reading its JSON result, and reporting back."
---

# Grading video with Just Color

**Just Color** (`justcolor`) converts, grades and gives a look to a video (or
several, or a folder of them), on the user's own machine, and writes a new file
beside each. It is
PonderDev's free tool: page https://ponderdev.com/justcolor, source
`ponder-dev/just-color`. Use it instead of hand-written ffmpeg filters: the
sliders map onto known filters in a fixed order, it measures the footage for
`--auto`, and it never writes over a file.

## Is it installed?

    command -v justcolor && justcolor --version

If not, the command line installs with `npm install -g @ponderdev/justcolor`
(Node 22 or newer). That install uses `ffmpeg` and `ffprobe` from the PATH,
built with libx264, so check `command -v ffmpeg ffprobe` too; if they're
missing, say so and suggest the system's package manager (`brew install
ffmpeg`, `apt install ffmpeg`, `winget install Gyan.FFmpeg`). The desktop app,
from the page's download button, carries its own ffmpeg and LUT. Ask before
installing anything.

`justcolor --help` and `justcolor --describe` only print, so they're safe to
run to check a flag. `--describe` is the full, current list as JSON.

## Build the command

Give it a video, several, or a folder (subfolders too): each is graded on its
own with the same settings, a folder's results into a new `folder (graded)`
beside it (`--beside` puts each beside its original; `-o` is for one video;
exit 3 means some were graded and some failed). The picture always goes through the same order: the
conversion LUT first, then the grade, then the look.

    justcolor clip.mp4 --auto --json
    justcolor clip.mp4 --exposure 20 --contrast 15 --json
    justcolor clip.mp4 --lut builtin --auto --json
    justcolor clip.mp4 --auto --saturation 0 --look grain -o out.mov --json

- **`--auto`** measures the footage and sets the sliders for it. Anything
  given by hand as well wins, so `--auto --saturation 0` is a fitted grade
  with one slider overridden. It's a good first try for "fix the color".
  A colour cast on the picture's greys is taken out, and a mild warm tinge (a
  golden hour, a lamp) is left alone, on purpose. A picture with next to no
  grey (a lawn, open sea) or of mostly one pale colour (a sky) keeps its
  colour, and a note says so; `--cast gently` corrects less.
- **The seven sliders**, each from -100 to 100 where 0 is the footage as shot:
  `--exposure` (midtones), `--contrast`, `--temperature` (positive is warmer),
  `--tint` (green against magenta), `--saturation` (-100 is nearly, not
  quite, black and white), `--highlights`, `--shadows`. Small numbers go a
  long way: 10 to 30 is a visible change.
- **`--lut builtin`** converts Sony S-Log3 (S-Gamut3.Cine) to normal Rec.709
  color. `--lut path/to/file.cube` uses the user's own LUT. Only use a LUT for
  footage shot in that log format; on normal footage it wrecks the picture.
- **`--look none|vhs|grain`** goes over the finished grade. Grain is noise,
  so its bitrate is held to about three times the source's (the size it can
  come to is on stderr and `maxBytes` in the result); `--full-grain` lifts
  that and writes over ten times the source.
- **`-o path`** writes somewhere else; its extension (`.mp4`, `.mov`, `.mkv`)
  picks the container, or give `--format`. By default it's `name-graded.mp4`
  beside the video, then `name-graded 2.mp4` and so on. It refuses to write
  over any existing file, the video or the LUT, and it can't write to stdout.
- **`--dry-run`** prints what the grade works out to and the ffmpeg command,
  and writes nothing. With `--json` the result is the whole plan: the sliders,
  what was measured, the filter chain and the command.
- **`--lossless`** is only for handing the result to another tool in a chain
  (H.264 at quantiser 0, several times the size, some players won't open it).
  Don't use it for a file the user will watch or send.

A grade is the one thing in this family of tools that has to be seen, and a
terminal can't show it. Say what you set and why, and suggest the user look
at the result; the desktop app shows the same grade live from the same
numbers.

It doesn't cut or resize, and the sound is copied across as it is (re-encoded to AAC only when the container can't hold it, and it says so). Trimming is Just Cut's job
(`justcut`) and sound is Just Sound's (`justsound`).

## Read the result

With `--json`, stdout is JSON lines: one `result` line (or an `error` line),
then a `done` line. The result carries `output` (the file written), `bytes`,
`format`, `look`, `lut`, `lossless`, `grade` (the slider values it used,
including the ones `--auto` chose), `width`, `height` and `duration`. Add
`--progress` to get progress as JSON lines on stderr.

Exit codes: 0 done; 2 a usage problem and nothing was started (a slider out of
range, a missing file, an output name it won't use, such as the input
itself); 1 it failed (a still picture, no video stream, a file ffmpeg can't
read, an encode error) and left nothing usable behind; 3 with several
videos or a folder, some graded and some failed (the JSON lines say which); 129, 130 or 143
stopped by a signal, with the part file deleted. On a 2, read the message,
fix the command and run it again; don't retry a 1 unchanged.

Encoding uses every CPU core for a while on a long video; on a shared machine
`nice -n 19 justcolor ...` keeps it polite.

## Report back

Give the output path in full, its size, and the slider values from `grade` in
plain words ("a little darker, more contrast, slightly warmer"). If the user
wanted a specific fix and `--auto` didn't get there, offer one slider change
at a time. The video and the LUT are only ever read, and nothing is uploaded:
Just Color makes no network connection. Don't send or upload the result
yourself unless the user asks.
