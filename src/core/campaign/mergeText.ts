const linesOf = (text: string) => (text === '' ? [] : text.split('\n'));

/** Which lines of `from` are still in `to`, as a longest common subsequence: the line's index there, else -1. */
function keptLines(from: string[], to: string[]): number[] {
  const width = to.length + 1;
  // common[i * width + j]: length of the subsequence of from[i..] and to[j..].
  const common = new Uint32Array((from.length + 1) * width);
  for (let i = from.length - 1; i >= 0; i--) {
    for (let j = to.length - 1; j >= 0; j--) {
      common[i * width + j] =
        from[i] === to[j]
          ? common[(i + 1) * width + j + 1]! + 1
          : Math.max(common[(i + 1) * width + j]!, common[i * width + j + 1]!);
    }
  }
  const kept = from.map(() => -1);
  let i = 0;
  let j = 0;
  while (i < from.length && j < to.length) {
    if (from[i] === to[j]) {
      kept[i++] = j++;
    } else if (common[(i + 1) * width + j]! >= common[i * width + j + 1]!) {
      i++;
    } else {
      j++;
    }
  }
  return kept;
}

/** Lines of `to` that are new since the kept ones: entry `n` holds those after `n` lines of the old text. */
function addedLines(kept: number[], to: string[]): string[][] {
  const added = Array.from({ length: kept.length + 1 }, (): string[] => []);
  const oldLine = new Map(kept.map((at, i) => [at, i]));
  let after = 0;
  to.forEach((line, j) => {
    const i = oldLine.get(j);
    if (i === undefined) {
      added[after]!.push(line);
    } else {
      after = i + 1;
    }
  });
  return added;
}

/**
 * `mine` with what was changed between `base` and `theirs`, line by line. `base` is the text both started from.
 * A line one side added is never dropped; where both changed the same line, both versions stay, mine first.
 */
export function mergeText(base: string, mine: string, theirs: string): string {
  let merged = mine;
  if (theirs !== base && theirs !== mine) {
    const lines = linesOf(base);
    const [mineLines, theirLines] = [linesOf(mine), linesOf(theirs)];
    const [mineKept, theirKept] = [keptLines(lines, mineLines), keptLines(lines, theirLines)];
    const [mineAdded, theirAdded] = [addedLines(mineKept, mineLines), addedLines(theirKept, theirLines)];
    merged = mineAdded
      .flatMap((added, i) => {
        const others = theirAdded[i]!;
        const same = others.length === added.length && others.every((line, n) => line === added[n]);
        const kept = i < lines.length && mineKept[i] !== -1 && theirKept[i] !== -1;
        return [...added, ...(same ? [] : others), ...(kept ? [lines[i]!] : [])];
      })
      .join('\n');
  }
  return merged;
}
