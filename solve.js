// diff-speed v8: a fast drop-in for makefun-diff 1.0.0.
//
// Same patch, byte for byte. The speed comes from three changes over the
// house baseline, none of which changes the answer:
//   1. Lines are interned to small integers (one Map per case, shared by
//      both texts), so every line comparison in the search is one integer
//      compare on flat Int32Arrays instead of a string compare.
//   2. Myers's greedy search runs on flat Int32Array V-rows (one snapshot
//      per edit depth) instead of allocating a linked-list path object per
//      step. The rule is the reference's own, exactly: furthest into the
//      old text wins, deletion wins a tie, no edge-diagonal pruning, a move
//      past either text's end is no candidate, and the first path to reach
//      both ends (lowest d, then lowest k) is the script.
//   3. The script is rebuilt by backtracking the V snapshots, then the
//      patch is rendered with the reference's own hunk rules (3 kept lines
//      of context, runs at most 6 kept lines apart share a hunk).
//
// Deterministic: no clock, no randomness, no environment reads; two runs
// over the same input return the same string.

/** The patch's first word. */
export const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
export const CONTEXT = 3;

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.charCodeAt(line.length - 1) === 10 ? `${op}${line}` : `${op}${line}\n%\n`;
}

/**
 * A text's lines as integer ids, each with its "\n" (the last one without,
 * when the text does not end in one). Lines equal as code units share one
 * id, so id equality is line equality. `baseIds` maps a line's body (without
 * its newline) to a base number; the id is base*2 + (has newline ? 1 : 0),
 * so "foo\n" and a bare final "foo" stay different lines. `lines` maps an
 * id back to the line's full text, built once per distinct line.
 */
function tokenize(text, baseIds, lines) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const out = new Int32Array(parts.length);
  let w = 0;
  for (let i = 0; i < last; i++) {
    const p = parts[i];
    let b = baseIds.get(p);
    if (b === undefined) {
      b = baseIds.size;
      baseIds.set(p, b);
    }
    const id = (b << 1) | 1;
    if (lines[id] === undefined) lines[id] = `${p}\n`;
    out[w++] = id;
  }
  if (parts[last] !== '') {
    const p = parts[last];
    let b = baseIds.get(p);
    if (b === undefined) {
      b = baseIds.size;
      baseIds.set(p, b);
    }
    const id = b << 1;
    if (lines[id] === undefined) lines[id] = p;
    out[w++] = id;
  }
  return out.subarray(0, w);
}

/**
 * The edit script of the middle slices A into B as runs [kind, count] in
 * order (kind 0 keep, 1 delete, 2 insert), following the reference's greedy
 * Myers search and its tie-break, reconstructed by backtracking the V
 * snapshots the forward pass kept.
 */
function myersRuns(A, B) {
  const N = A.length;
  const M = B.length;
  // Vs[d] is the V-row after d edits: Vs[d][k + d + 2] is the furthest
  // old-lines count reached on diagonal k (x - y = k) after that depth's
  // snake, or -1 when the diagonal is unreachable at that depth. Two -1
  // pads on each side make the edge diagonals read as unreachable, so the
  // loop needs no k > -d / k < d guards.
  const Vs = [];
  let v = new Int32Array(5);
  v[0] = -1;
  v[1] = -1;
  v[3] = -1;
  v[4] = -1;
  let x = 0;
  while (x < N && x < M && A[x] === B[x]) x++;
  v[2] = x;
  Vs.push(v);
  let D = 0;
  let K = 0;
  if (x !== N || x !== M) {
    outer: for (let d = 1; ; d++) {
      v = new Int32Array(2 * d + 5);
      v[0] = -1;
      v[1] = -1;
      v[2 * d + 3] = -1;
      v[2 * d + 4] = -1;
      const vp = Vs[d - 1];
      for (let k = -d; k <= d; k += 2) {
        // Deletion from diagonal k - 1, insertion from diagonal k + 1.
        // A move past either text's end is no candidate.
        const delBase = vp[k + d];
        let bx = delBase >= 0 && delBase < N ? delBase + 1 : -1;
        const insBase = vp[k + d + 2];
        if (insBase >= 0 && insBase - k - 1 < M && (bx < 0 || insBase > bx)) bx = insBase;
        if (bx < 0) {
          v[k + d + 2] = -1;
          continue;
        }
        // The snake: every line equal in both, as far as it goes.
        const lim = bx + Math.min(N - bx, M - (bx - k));
        while (bx < lim && A[bx] === B[bx - k]) bx++;
        v[k + d + 2] = bx;
        if (bx === N && bx - k === M) {
          D = d;
          K = k;
          Vs.push(v);
          break outer;
        }
      }
      Vs.push(v);
    }
  }

  // Backtrack the snapshots: at (d, k) the step came from the predecessor
  // the forward pass chose (same comparison, same tie-break), and the
  // snake is the gap between the step's landing point and V[d][k].
  const rev = [];
  let d = D;
  let k = K;
  x = Vs[D][K + D + 2];
  while (d > 0) {
    const vp = Vs[d - 1];
    let prevK;
    let isDel;
    if (k === -d) {
      prevK = k + 1;
      isDel = false;
    } else if (k === d) {
      prevK = k - 1;
      isDel = true;
    } else {
      const delBase = vp[k + d];
      const insBase = vp[k + d + 2];
      const delOk = delBase >= 0 && delBase < N;
      const insOk = insBase >= 0 && insBase - k - 1 < M;
      const delX = delOk ? delBase + 1 : -1;
      const insX = insOk ? insBase : -1;
      if (delX >= 0 && (insX < 0 || delX >= insX)) {
        prevK = k - 1;
        isDel = true;
      } else {
        prevK = k + 1;
        isDel = false;
      }
    }
    const prevX = vp[prevK + d + 1];
    const stepX = isDel ? prevX + 1 : prevX;
    const snake = x - stepX;
    if (snake > 0) rev.push([KEEP, snake]);
    rev.push([isDel ? DELETE : INSERT, 1]);
    x = prevX;
    k = prevK;
    d--;
  }
  if (x > 0) rev.push([KEEP, x]);

  // Reverse and merge consecutive runs of one kind.
  const runs = [];
  for (let i = rev.length - 1; i >= 0; i--) {
    const r = rev[i];
    const lastRun = runs[runs.length - 1];
    if (lastRun !== undefined && lastRun[0] === r[0]) lastRun[1] += r[1];
    else runs.push([r[0], r[1]]);
  }
  return runs;
}

/** make.fun's own patch of input.old into input.new (the header). */
export function diffPatch(oldText, newText) {
  const baseIds = new Map();
  const lines = [];
  const a = tokenize(oldText, baseIds, lines);
  const b = tokenize(newText, baseIds, lines);
  const n = a.length;
  const m = b.length;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push([KEEP, prefix]);
  runs.push(...myersRuns(a.subarray(prefix, n - suffix), b.subarray(prefix, m - suffix)));
  if (suffix > 0) runs.push([KEEP, suffix]);

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r[0] === KEEP) {
      o += r[1];
      p += r[1];
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r[0] === DELETE) {
      c.dels += r[1];
      o += r[1];
      deleted += r[1];
    } else {
      c.ins += r[1];
      p += r[1];
      inserted += r[1];
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', lines[a[at]]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', lines[a[c.o + i]]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', lines[b[c.p + i]]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', lines[a[at]]));
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  return diffPatch(input.old, input.new);
}
