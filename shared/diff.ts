import type { DiffLine } from './types';

/**
 * Line-based diff (LCS dynamic programming) used by the Error Lens.
 * Shared by the main process (fills `TestCaseResult.diff`) and the renderer.
 *
 * Comparison ignores trailing whitespace and a single trailing newline,
 * which is how compilers/runtimes actually differ from hand-written
 * expected output. Display text is the original (untrimmed) line.
 * Complexity O(n*m) in line counts — capped so a pathological output
 * cannot freeze the UI.
 */

const MAX_DIFF_LINES = 2000;

function splitLines(text: string): string[] {
  const normalized = text.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.slice(0, MAX_DIFF_LINES);
}

function comparable(line: string): string {
  return line.replace(/\s+$/, '');
}

export function diffLines(expected: string, actual: string): DiffLine[] {
  const exp = splitLines(expected);
  const act = splitLines(actual);
  const n = exp.length;
  const m = act.length;

  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] =
        comparable(exp[i]) === comparable(act[j])
          ? dp[i + 1][j + 1] + 1
          : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (comparable(exp[i]) === comparable(act[j])) {
      out.push({ type: 'equal', text: exp[i], expectedLine: i + 1, actualLine: j + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: 'delete', text: exp[i], expectedLine: i + 1 });
      i++;
    } else {
      out.push({ type: 'insert', text: act[j], actualLine: j + 1 });
      j++;
    }
  }
  while (i < n) {
    out.push({ type: 'delete', text: exp[i], expectedLine: i + 1 });
    i++;
  }
  while (j < m) {
    out.push({ type: 'insert', text: act[j], actualLine: j + 1 });
    j++;
  }
  return out;
}

export function outputsMatch(expected: string, actual: string): boolean {
  return diffLines(expected, actual).every((l) => l.type === 'equal');
}
