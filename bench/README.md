# The colour cast bench

It measures the automatic grade's colour cast estimate (src/cast.js): how
closely it finds a cast added to a balanced picture, and how much it changes a
picture that has none. Temperature from version 1.0.4 is scored beside it.

Run it from the project folder:

    nice -n 10 node bench/bench-cast.cjs

`--jobs N` sets how many pictures are worked on at once (2 unless asked),
`--limit N` takes only the first N dataset pictures, `--no-dataset` uses the
everyday photographs alone and `--tau T` scores one more value of tau (the
size of shift, in log chroma, that is half believed). The first
run downloads about 200 MB into `~/.cache/justcolor-bench`, and a full run takes
about ten minutes with two jobs on a busy machine.

## Held out

The dataset is in two fixed halves, chosen by file name (the first byte of the
SHA-1 of the name: even is the fitting half). The constants of src/cast.js are
set on the fitting half only: its pictures, the casts added to them and four
close-ups cut from each. The held-out half and the everyday photographs only
score them. Every picture is read after the levels stretch the automatic grade
would put on it, as the app reads it. `expected.json` records the figures, the
constants they came from and a fingerprint of the measuring code, and
`npm test` fails when either moves without it. After a change that is meant,
run the bench with `--write-expected`.

`node bench/real-report.cjs <folder>` reports what the estimate does to videos
of your own. It is a report, not a score.

The bench fetches the Gehler-Shi pictures and their 2018 ground truth into a local cache on the machine that runs it; nothing from either is committed, shipped or published, and anything written about the bench reports only our scores and cites the datasets. The NUS set is not used.

The datasets:

- P. Gehler, C. Rother, A. Blake, T. Minka and T. Sharp, "Bayesian color constancy revisited", CVPR 2008.
- L. Shi and B. Funt, "Re-processed version of the Gehler color constancy dataset of 568 images".
- G. Hemrit, G. Finlayson and B. Funt, "Rehabilitating the ColorChecker dataset for illuminant estimation", Color Imaging Conference 2018.
