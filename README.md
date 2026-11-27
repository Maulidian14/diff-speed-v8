# diff-speed v8 — Diff two texts faster

[![repo size](https://img.shields.io/github/repo-size/Maulidian14/diff-speed-v8)](https://github.com/Maulidian14/diff-speed-v8)
[![last commit](https://img.shields.io/github/last-commit/Maulidian14/diff-speed-v8)](https://github.com/Maulidian14/diff-speed-v8/commits/main)
[![license](https://img.shields.io/github/license/Maulidian14/diff-speed-v8)](https://github.com/Maulidian14/diff-speed-v8/blob/main/LICENSE)

A fast drop-in for **makefun-diff 1.0.0** — make.fun's own line diff — entered in
[diff-speed-01-run-20261126](https://make.fun/c/diff-speed-01-run-20261126)
("Diff two texts faster", $100, reward ranking: Live practice → dev deadline
29 Nov 2026 13:07 WIB → final run 29 Nov 13:17 – 6 Des 13:07 WIB).

`run(input)` returns, for `{ old, new }`, exactly the patch string
makefun-diff 1.0.0 returns — same header, same hunks, same tie-break —
only faster.

## How it is faster

The house baseline runs Myers's greedy search on linked-list path objects
(one allocation per step) and compares lines as strings. This entry keeps
the reference's rule exactly and changes only the machinery:

1. **Lines are interned to small integers** (one `Map` per case, shared by
   both texts), so every line comparison in the search is one integer
   compare on flat `Int32Array`s instead of a string compare.
2. **Myers runs on flat `Int32Array` V-rows** (one snapshot per edit depth)
   instead of allocating a path object per step. The rule is the
   reference's own: furthest into the old text wins, deletion wins a tie,
   no edge-diagonal pruning, a move past either text's end is no candidate,
   and the first path to reach both ends (lowest `d`, then lowest `k`) is
   the script. Rows are padded with `-1` sentinels so the edge diagonals
   read as unreachable without branches, and the snake walk is a single
   bounded loop.
3. **The script is rebuilt by backtracking the V snapshots**, then the
   patch is rendered with the reference's own hunk rules (3 kept lines of
   context, runs at most 6 kept lines apart share a hunk).

Deterministic: no clock, no randomness, no environment reads; two runs over
the same input return byte-identical output.

## Local verification (practice set, 4 cases)

Run the entry on the kit's practice set and score it against the reference:

```sh
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=/tmp/out node main.ts
```

Results on this machine (Node v24.22.1, `run()` medians over 5 alternating
rounds, same process):

| case | baseline | v8 | speedup |
| ---- | -------- | -- | ------- |
| g-0001 | 359.1 ms | 92.4 ms | 3.88× |
| g-0002 | 424.1 ms | 96.0 ms | 4.42× |
| g-0003 | 333.5 ms | 83.4 ms | 4.00× |
| g-0004 | 325.0 ms | 78.1 ms | 4.16× |
| **total** | **1441.7 ms** | **350.0 ms** | **4.12×** |

Scorer: **passed 1, cases_passed 4/4** — every answer byte-identical to
makefun-diff 1.0.0's. Two runs produce byte-identical `answers.json`
(SHA-256 compared).

## Layout

- `main.ts` — the house driver: reads `/input/cases.json`, answers each case
  with `run()` from `solve.js`, writes `/output/answers.json`.
- `solve.js` — the fast diff: `run(input)` / `diffPatch(oldText, newText)`.
- `LICENSE` — MIT.

## Note for the next rounds

The leaderboard was empty when this entry was built (0 submissions), so
there was no Top-3 to study; the standard of comparison was the kit itself
(RULES.txt + the house baseline + the practice set). Before any 2nd/3rd
submit, re-check the live leaderboard and compare scores first.
