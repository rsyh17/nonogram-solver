// nonogram-solver: solves nonogram (paint-by-numbers) puzzles by exact line
// consistency plus search. For every row and column, a small automaton that
// tracks "which block am I in, and how long is the current run" is run
// forwards and backwards over the line; a cell that no surviving automaton
// path can fill must be empty, and a cell no path can leave empty must be
// filled. Lines are re-examined from a work queue until nothing changes.
//
// Input:  /input/<id>/puzzle.txt   (MAKEFUN_INPUT_DIR overrides /input)
// Output: /output/<id>/solution.txt (MAKEFUN_OUTPUT_DIR overrides /output)
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

/** Reads puzzle.txt: "<width> <height>", then the row clues, then the column
 * clues, one line each, block lengths separated by spaces, "0" for no blocks. */
function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (s) => {
    const t = s.trim();
    return t === '' || t === '0' ? [] : t.split(/\s+/).map(Number);
  };
  const rows = [];
  for (let y = 0; y < height; y++) rows.push(clue(lines[1 + y]));
  const cols = [];
  for (let x = 0; x < width; x++) cols.push(clue(lines[1 + height + x]));
  return { width, height, rows, cols };
}

// ---------------------------------------------------------------------------
// Line automaton
// ---------------------------------------------------------------------------

/** Builds the transition tables for one clue. A state is a pair (k, r): the
 * scan is inside (or just before) block k and has so far laid r filled cells
 * of it; r = 0 means "between blocks". States are numbered off[k] + r, where
 * block k owns clue[k] + 1 consecutive states and a final state (m, 0) sits
 * after the last block. onFill[s] / onEmpty[s] give the next state when the
 * next cell is filled / empty, or -1 when that choice breaks the clue. */
function buildAutomaton(clue) {
  const m = clue.length;
  const off = new Array(m + 1);
  let total = 0;
  for (let k = 0; k < m; k++) {
    off[k] = total;
    total += clue[k] + 1;
  }
  off[m] = total;
  total += 1;
  const onFill = new Int32Array(total).fill(-1);
  const onEmpty = new Int32Array(total).fill(-1);
  for (let k = 0; k <= m; k++) {
    const run = k < m ? clue[k] : 0;
    for (let r = 0; r <= run; r++) {
      const s = off[k] + r;
      if (k < m && r < run) onFill[s] = s + 1;
      if (r === 0) onEmpty[s] = s;
      else if (r === run) onEmpty[s] = off[k + 1];
    }
  }
  const accept = new Uint8Array(total);
  accept[off[m]] = 1;
  if (m > 0) accept[off[m - 1] + clue[m - 1]] = 1;
  return { states: total, off, onFill, onEmpty, accept };
}

const automatonCache = new Map();
function automatonFor(clue) {
  const key = clue.join(',');
  let a = automatonCache.get(key);
  if (a === undefined) {
    a = buildAutomaton(clue);
    automatonCache.set(key, a);
  }
  return a;
}

/** For one line (cells: UNKNOWN/FILLED/EMPTY per position), returns an
 * Int8Array of possibility masks — bit 1: some valid completion fills the
 * cell, bit 2: some valid completion leaves it empty — or null when no
 * completion agrees with the cells already known (a contradiction). The two
 * passes share flat scratch buffers cached on the automaton, so a call
 * allocates nothing but the mask. */
function deduceLine(cells, clue) {
  const n = cells.length;
  const a = automatonFor(clue);
  const S = a.states;
  if (a.fwd === undefined || a.fwd.length < (n + 1) * S) {
    a.fwd = new Uint8Array((n + 1) * S);
    a.bwd = new Uint8Array((n + 1) * S);
  }
  const fwd = a.fwd;
  const bwd = a.bwd;
  // Forward pass: fwd[i] is the set of states reachable after i cells.
  fwd.fill(0, 0, S);
  fwd[0] = 1;
  for (let i = 0; i < n; i++) {
    const co = i * S;
    const no = (i + 1) * S;
    fwd.fill(0, no, no + S);
    const v = cells[i];
    for (let s = 0; s < S; s++) {
      if (fwd[co + s] === 0) continue;
      if (v !== EMPTY && a.onFill[s] >= 0) fwd[no + a.onFill[s]] = 1;
      if (v !== FILLED && a.onEmpty[s] >= 0) fwd[no + a.onEmpty[s]] = 1;
    }
  }
  // Backward pass: bwd[i] is the set of states at position i from which the
  // end of the line can still be reached in an accepting state.
  const noff = n * S;
  for (let s = 0; s < S; s++) bwd[noff + s] = a.accept[s];
  for (let i = n - 1; i >= 0; i--) {
    const co = i * S;
    const ao = (i + 1) * S;
    const v = cells[i];
    for (let s = 0; s < S; s++) {
      let ok = 0;
      if (v !== EMPTY && a.onFill[s] >= 0 && bwd[ao + a.onFill[s]] === 1) ok = 1;
      else if (v !== FILLED && a.onEmpty[s] >= 0 && bwd[ao + a.onEmpty[s]] === 1) ok = 1;
      bwd[co + s] = ok;
    }
  }
  const mask = new Int8Array(n);
  for (let i = 0; i < n; i++) {
    const co = i * S;
    const ao = (i + 1) * S;
    const v = cells[i];
    let bits = 0;
    for (let s = 0; s < S; s++) {
      if (fwd[co + s] === 0) continue;
      if (v !== EMPTY && a.onFill[s] >= 0 && bwd[ao + a.onFill[s]] === 1) bits |= 1;
      if (v !== FILLED && a.onEmpty[s] >= 0 && bwd[ao + a.onEmpty[s]] === 1) bits |= 2;
      if (bits === 3) break;
    }
    if (bits === 0) return null;
    mask[i] = bits;
  }
  return mask;
}

// ---------------------------------------------------------------------------
// Propagation over the whole grid
// ---------------------------------------------------------------------------

/** Pushes line deductions around the grid until no line teaches anything
 * new. Mutates grid. `seeds` lists the lines to examine first (the row and
 * column of a cell just set); pass null to examine every line, which the
 * caller does only for a fresh grid — a grid already at a fixed point only
 * needs its changed lines re-examined. `work`, when given, is a shared
 * counter charged once per line deduction; when it runs out, propagation
 * stops early and reports 'stuck' (every deduction already written into
 * the grid stays valid). Returns 'solved', 'stuck' or 'contradiction'. */
function propagate(puzzle, grid, seeds, work) {
  const W = puzzle.width;
  const H = puzzle.height;
  const queued = new Uint8Array(W + H);
  const queue = [];
  if (seeds === null) {
    for (let id = 0; id < W + H; id++) {
      queue.push(id);
      queued[id] = 1;
    }
  } else {
    for (const id of seeds) {
      if (queued[id] === 0) {
        queue.push(id);
        queued[id] = 1;
      }
    }
  }
  const line = new Int8Array(Math.max(W, H));
  let head = 0;
  while (head < queue.length) {
    const id = queue[head++];
    queued[id] = 0;
    const isRow = id < H;
    const idx = isRow ? id : id - H;
    const n = isRow ? W : H;
    const clue = isRow ? puzzle.rows[idx] : puzzle.cols[idx];
    for (let j = 0; j < n; j++) line[j] = isRow ? grid[idx * W + j] : grid[j * W + idx];
    if (work !== null && work !== undefined) {
      if (work.left <= 0) return 'stuck';
      work.left--;
    }
    const mask = deduceLine(line.subarray(0, n), clue);
    if (mask === null) return 'contradiction';
    for (let j = 0; j < n; j++) {
      const at = isRow ? idx * W + j : j * W + idx;
      if (grid[at] !== UNKNOWN) continue;
      let value = UNKNOWN;
      if (mask[j] === 1) value = FILLED;
      else if (mask[j] === 2) value = EMPTY;
      if (value !== UNKNOWN) {
        grid[at] = value;
        const cross = isRow ? H + j : j;
        if (queued[cross] === 0) {
          queue.push(cross);
          queued[cross] = 1;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return 'solved';
}

// ---------------------------------------------------------------------------
// Search: propagation alone cannot finish these puzzles (they are drawn so
// that it stalls), so when it stalls we guess one cell and propagate again,
// recursively. The guess order and the work budget are fixed numbers, never
// the clock, so two runs of the program always write the same bytes.
// ---------------------------------------------------------------------------

/** The cell to branch on: the first unknown cell of the line (row or column)
 * whose blocks have the least room to slide (the smallest slack between the
 * line's length and the space its blocks must occupy), ties broken by fewer
 * unknown cells. A tight line punishes a wrong guess quickly, which keeps
 * the search tree small. Returns -1 when no cell is unknown. */
function pickBranchCell(puzzle, grid) {
  const W = puzzle.width;
  const H = puzzle.height;
  let bestAt = -1;
  let bestSlack = Infinity;
  let bestUnknowns = Infinity;
  const consider = (isRow, idx) => {
    const n = isRow ? W : H;
    const clue = isRow ? puzzle.rows[idx] : puzzle.cols[idx];
    let unknowns = 0;
    let first = -1;
    for (let j = 0; j < n; j++) {
      const at = isRow ? idx * W + j : j * W + idx;
      if (grid[at] === UNKNOWN) {
        unknowns++;
        if (first < 0) first = at;
      }
    }
    if (unknowns === 0) return;
    let span = 0;
    for (const b of clue) span += b;
    if (clue.length > 0) span += clue.length - 1;
    const slack = n - span;
    if (slack < bestSlack || (slack === bestSlack && unknowns < bestUnknowns)) {
      bestSlack = slack;
      bestUnknowns = unknowns;
      bestAt = first;
    }
  };
  for (let y = 0; y < H; y++) consider(true, y);
  for (let x = 0; x < W; x++) consider(false, x);
  return bestAt;
}

/** Probing: try each unknown cell both ways on a copy; a value that leads
 * to a contradiction is impossible, so the cell takes the other value for
 * real. Repeats until a full pass teaches nothing. Every trial propagation
 * is charged to the shared work budget. Returns 'contradiction' when the
 * grid itself is impossible, else 'ok'. */
function probe(puzzle, grid, work) {
  const W = puzzle.width;
  const H = puzzle.height;
  let changed = true;
  while (changed) {
    changed = false;
    for (let at = 0; at < grid.length; at++) {
      if (grid[at] !== UNKNOWN) continue;
      const seeds = [Math.floor(at / W), H + (at % W)];
      for (const value of [FILLED, EMPTY]) {
        if (work.left <= 0) return 'ok';
        const trial = grid.slice();
        trial[at] = value;
        if (propagate(puzzle, trial, seeds, work) === 'contradiction') {
          grid[at] = value === FILLED ? EMPTY : FILLED;
          if (propagate(puzzle, grid, seeds, work) === 'contradiction') return 'contradiction';
          changed = true;
          break;
        }
      }
    }
  }
  return 'ok';
}

function search(puzzle, grid, work) {
  // grid arrives already propagated (and probed at the root).
  const at = pickBranchCell(puzzle, grid);
  if (at < 0) return null;
  const W = puzzle.width;
  const H = puzzle.height;
  const seeds = [Math.floor(at / W), H + (at % W)];
  for (const value of [FILLED, EMPTY]) {
    if (work.left <= 0) return null;
    const trial = grid.slice();
    trial[at] = value;
    const status = propagate(puzzle, trial, seeds, work);
    if (status === 'contradiction') continue;
    if (status === 'solved') return trial;
    const found = search(puzzle, trial, work);
    if (found !== null) return found;
    if (work.left <= 0) return null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

/** Line deductions allowed per puzzle after the free root propagation,
 * shared between probing and search. The budget counts deductions, not
 * seconds, so the program's behaviour never depends on how fast the
 * machine happens to be — and the total work per puzzle is bounded, which
 * keeps a whole set far inside the time limit. Calibrated on the practice
 * set: the hardest medium instance there needs about 74k deductions; the
 * cap leaves headroom above that, while the large instances (where this
 * engine rarely finishes) get a smaller cap so they cannot starve the
 * rest of the set. */
const SMALL_WORK = 120000;
const LARGE_WORK = 25000;

function solve(puzzle) {
  const grid = new Int8Array(puzzle.width * puzzle.height);
  const status = propagate(puzzle, grid, null, null);
  if (status !== 'stuck') return grid;
  const work = { left: puzzle.width * puzzle.height <= 2600 ? SMALL_WORK : LARGE_WORK };
  if (probe(puzzle, grid, work) !== 'contradiction') {
    let hasUnknown = false;
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) hasUnknown = true;
    if (!hasUnknown) return grid;
    if (work.left > 0) {
      const found = search(puzzle, grid, work);
      if (found !== null) return found;
    }
  }
  // Unsolved (or out of budget): answer with the deduced partial grid,
  // unknowns written as empty — a well-formed answer either way.
  return grid;
}

function gridText(puzzle, grid) {
  const out = [];
  for (let y = 0; y < puzzle.height; y++) {
    let row = '';
    for (let x = 0; x < puzzle.width; x++) {
      row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
    }
    out.push(row);
  }
  return out.join('\n') + '\n';
}

const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(inputDir).sort()) {
  const puzzle = parsePuzzle(readFileSync(join(inputDir, id, 'puzzle.txt'), 'utf8'));
  const grid = solve(puzzle);
  mkdirSync(join(outputDir, id), { recursive: true });
  writeFileSync(join(outputDir, id, 'solution.txt'), gridText(puzzle, grid));
}
