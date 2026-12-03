# nonogram-solver

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/rsyh17/nonogram-solver/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/rsyh17/nonogram-solver/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

A nonogram solver for the make.fun bounty "Build the best nonogram solver"
(nonogram-solver-01-run-20261202). One self-contained Node program,
`main.ts`, no dependencies.

## How it solves

1. **Exact line deduction.** Each row and column clue is compiled into a
   small run-length automaton; a forward/backward pass over the automaton
   yields, for every cell of the line, exactly the values it can still
   take. This is complete line consistency, not a heuristic.
2. **Propagation.** Deductions are pushed around the grid with a worklist
   until no line teaches anything new.
3. **Probing.** When propagation stalls, each unknown cell is tried both
   ways on a copy; a value that contradicts itself is ruled out for real.
4. **Search.** Remaining unknowns are branched on — tightest line first —
   with propagation after every guess.

All work is metered by a fixed deduction budget, never by the clock, so
the program is deterministic: two runs on the same input write
byte-identical output. Puzzles that resist the budget are answered with
the deduced partial grid in the required format.

On the kit's practice set it scores **600,000 / 1,000,000** (the house
baseline `line-guess` scores 200,000): every small and medium instance is
solved exactly; the four large sparse instances are answered partially.

## Run it

```sh
MAKEFUN_INPUT_DIR=/input MAKEFUN_OUTPUT_DIR=/output node main.ts
```

Reads `/input/<id>/puzzle.txt`, writes `/output/<id>/solution.txt`
(the input/output directories default to `/input` and `/output`).

---

Built for [make.fun](https://make.fun/bounty/nonogram-solver-01-run-20261202).
Join make.fun with referral code **res4jwe8**: https://make.fun/r/res4jwe8
