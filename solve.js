// diff-speed-01-run-20261126: a faster drop-in for makefun-diff 1.0.0.
//
// run(input) returns exactly what makefun-diff 1.0.0 returns for the same
// input: make.fun's own patch of { old, new }, as one JSON string. The rule it
// follows is the one the competition states: cut each text into lines after
// every "\n" (a "\r" is part of its line, a last line with no "\n" is a line
// too); keep the common prefix of lines, then the common suffix of what is
// left; between them run Myers's greedy search from the first lines, keeping
// on each diagonal the path that reaches furthest into the old text and, when
// a deletion and an insertion reach the same point, the deletion's, never
// moving past either text's end, pruning no edge diagonal, and following every
// run of lines equal in both as far as it goes; the first path to reach both
// ends is the script. Then format the patch with up to 3 kept lines of
// context around each change run, runs at most 6 kept lines apart sharing a
// hunk, deletions before insertions in each run, and a "%" line after a line
// that ends its text with no newline.
//
// How it is faster than the house baseline: the baseline rebuilds a linked
// list of path components at every step of the search, one object per edit and
// per kept run, and compares line strings. This module instead interns every
// distinct line once (so the search compares small integers), keeps one
// furthest-x value per diagonal in typed arrays, stores the whole trace, and
// backtracks from the end to recover the one script the forward search found.
// The hot loops allocate nothing. No cache is kept between cases: each run()
// call interns, searches and formats from scratch.

/** The patch's first word. */
const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
const CONTEXT = 3;

/** The op of a kept, a deleted and an inserted line, as the patch writes them. */
const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/** A diagonal no path reached: larger than any line count, so the "a move past the end is no candidate" checks read it as invalid on their own. */
const DEAD = 0x40000000;

/**
 * A text's lines, each with its "\n" (the last one without, when the text does
 * not end in one). The empty text has no lines; "\n" has one, an empty line.
 */
function tokenize(text) {
  const parts = text.split('\n');
  const lines = [];
  const last = parts.length - 1;
  for (let i = 0; i < last; i++) lines.push(parts[i] + '\n');
  if (parts[last] !== '') lines.push(parts[last]);
  return lines;
}

/**
 * The runs of the edit script of the middle region (two line arrays of
 * lengths N and M, already stripped of their common prefix and suffix):
 * [{ kind, count }], in order. The forward search stores, for every d, the
 * furthest x reached on each diagonal; the backtrack then walks those rows
 * from the end, re-deciding each step's move with the same rule the forward
 * search used, so the script it recovers is the forward search's own.
 */
function middleRuns(A, B, N, M) {
  // trace[d] is an Int32Array of 2d+1 furthest-x values, diagonal k at k + d.
  const trace = [];

  // d = 0: the snake from the first lines.
  let x = 0;
  let y = 0;
  while (x < N && y < M && A[x] === B[y]) {
    x++;
    y++;
  }
  const first = new Int32Array(1);
  first[0] = x;
  trace.push(first);

  let D = 0;
  let done = x >= N && y >= M;
  // Only the diagonal N - M can reach both ends, so each row is checked for
  // it once, after the row is complete, instead of at every diagonal: the
  // cells after it in that row depend only on the previous row, and the
  // backtrack never reads the final row, so finishing the row changes nothing.
  const km = N - M;
  for (let d = 1; !done && d <= N + M; d++) {
    const prev = trace[d - 1];
    const base = d - 1;
    const cur = new Int32Array(2 * d + 1);
    // The two edge diagonals have only one neighbour each: k = -d only
    // inserts (from diagonal -d + 1), k = d only deletes (from d - 1).
    let nx = prev[0];
    if (nx - (-d + 1) < M) {
      let ny = nx + d;
      while (nx < N && ny < M && A[nx] === B[ny]) {
        nx++;
        ny++;
      }
      cur[0] = nx;
    } else {
      cur[0] = DEAD;
    }
    // Interior diagonals: both neighbours are in range of the previous row,
    // so their values are read directly; DEAD reads fail the end checks.
    let iB = 0;
    let iA = 2;
    let iW = 2;
    for (let k = -d + 2; k <= d - 2; k += 2, iB += 2, iA += 2, iW += 2) {
      const below = prev[iB];
      const above = prev[iA];
      // A deletion moves one old line past the (d-1) point on k - 1; an
      // insertion moves one new line past the (d-1) point on k + 1. A move
      // past the end of either text is no candidate.
      const canDel = below < N;
      const canIns = above - (k + 1) < M;
      let nx2;
      if (canDel && (!canIns || below + 1 >= above)) nx2 = below + 1;
      else if (canIns) nx2 = above;
      else {
        cur[iW] = DEAD;
        continue;
      }
      // Follow every run of lines equal in both as far as it goes.
      let ny2 = nx2 - k;
      while (nx2 < N && ny2 < M && A[nx2] === B[ny2]) {
        nx2++;
        ny2++;
      }
      cur[iW] = nx2;
    }
    nx = prev[2 * base];
    if (nx < N) {
      nx++;
      let ny = nx - d;
      while (nx < N && ny < M && A[nx] === B[ny]) {
        nx++;
        ny++;
      }
      cur[2 * d] = nx;
    } else {
      cur[2 * d] = DEAD;
    }
    trace.push(cur);
    if (km >= -d && km <= d && ((km + d) & 1) === 0 && cur[km + d] === N) {
      D = d;
      done = true;
    }
  }
  if (!done) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Backtrack from (N, M) at d = D, collecting runs in reverse order.
  const rev = [];
  const addRev = (kind, count) => {
    if (count <= 0) return;
    const last = rev[rev.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else rev.push({ kind, count });
  };
  let cx = N;
  let cy = M;
  for (let d = D; d >= 1; d--) {
    const k = cx - cy;
    const prev = trace[d - 1];
    const base = d - 1;
    const below = k - 1 >= -base && k - 1 <= base ? prev[k - 1 + base] : DEAD;
    const above = k + 1 >= -base && k + 1 <= base ? prev[k + 1 + base] : DEAD;
    const canDel = below < N;
    const canIns = above - (k + 1) < M;
    if (canDel && (!canIns || below + 1 >= above)) {
      // Deletion: from (below, below - (k - 1)) to (below + 1, below - (k - 1)),
      // then the snake up to (cx, cy).
      addRev(KEEP, cx - (below + 1));
      addRev(DELETE, 1);
      cx = below;
      cy = below - (k - 1);
    } else {
      // Insertion: from (above, above - (k + 1)) to (above, above - k),
      // then the snake up to (cx, cy).
      addRev(KEEP, cx - above);
      addRev(INSERT, 1);
      cx = above;
      cy = above - (k + 1);
    }
  }
  // d = 0: the snake from the first lines.
  addRev(KEEP, cx);
  rev.reverse();
  return rev;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/** makefun-diff 1.0.0's answer for one case's input: its patch of { old, new }. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length;
  const m = b.length;

  // Intern every distinct line once, so the search compares integers. A
  // null-prototype object is the fastest string-keyed table here; it holds no
  // inherited properties, so any line, "__proto__" included, is a plain key.
  const ids = Object.create(null);
  const A = new Int32Array(n);
  const B = new Int32Array(m);
  let next = 0;
  for (let i = 0; i < n; i++) {
    const s = a[i];
    let id = ids[s];
    if (id === undefined) { id = next++; ids[s] = id; }
    A[i] = id;
  }
  for (let j = 0; j < m; j++) {
    const s = b[j];
    let id = ids[s];
    if (id === undefined) { id = next++; ids[s] = id; }
    B[j] = id;
  }

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;

  // The middle region's runs, with the prefix and suffix kept around them.
  const runs = [];
  const pushRun = (kind, count) => {
    if (count <= 0) return;
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === kind) last.count += count;
    else runs.push({ kind, count });
  };
  pushRun(KEEP, prefix);
  for (const r of middleRuns(A.subarray(prefix, n - suffix), B.subarray(prefix, m - suffix), n - prefix - suffix, m - prefix - suffix)) {
    pushRun(r.kind, r.count);
  }
  pushRun(KEEP, suffix);

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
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

  const out = [FORMAT + ' old=' + n + ' new=' + m + ' hunks=' + hunks.length + ' deleted=' + deleted + ' inserted=' + inserted + '\n'];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push('@ ' + (oldStart + 1) + ' ' + (oldEnd - oldStart) + ' ' + (newStart + 1) + ' ' + (newEnd - newStart) + '\n');
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written(KEEP, a[at]));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, a[at]));
  }
  return out.join('');
}
