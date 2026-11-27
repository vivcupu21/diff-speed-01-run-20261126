# Diff two texts faster — make.fun entry

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/c/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/vivcupu21/diff-speed-01-run-20261126/rank.svg)](https://make.fun/c/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/vivcupu21/diff-speed-01-run-20261126/reward.svg)](https://make.fun/c/diff-speed-01-run-20261126)

A faster drop-in for makefun-diff 1.0.0, for the make.fun competition
[Diff two texts faster, 27 November 2026](https://make.fun/c/diff-speed-01-run-20261126)
($100, 1st–10th place $10 each, deadline 29 November 2026 13:07 WIB).

`solve.js` returns exactly what makefun-diff 1.0.0 returns for every input —
its patch of `{ old, new }` — computed the same way the competition states
it (common prefix, then common suffix, then Myers's greedy search with the
deletion tie-break, no edge pruning, snakes followed to the end), but faster:
lines are interned once so the search compares small integers, the search
keeps one furthest-x value per diagonal in typed arrays, the whole trace is
kept for a backtrack that recovers the forward search's own script, and the
hot loops allocate nothing. `main.ts` is the program the harness runs: it
reads every case from `/input/cases.json`, answers each one alone with `run`,
and writes `/output/answers.json`.

Run it locally against the practice set from the kit:

```sh
MAKEFUN_INPUT_DIR=./practice/input MAKEFUN_OUTPUT_DIR=./out node main.ts
```

No dependencies, no network, no build step. Node 22. MIT licensed.
