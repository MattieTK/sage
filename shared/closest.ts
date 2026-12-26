// "Did you mean …?": the candidate a mistyped word most likely meant.
import { norm } from './pagesearch';

/** how many typing slips apart two words are: a letter added, dropped or changed, or two neighbours swapped */
export function slips(a: string, b: string): number {
  const rows: number[][] = [];
  for (let i = 0; i <= a.length; i++) {
    rows.push([i]);
    for (let j = 1; j <= b.length; j++) {
      if (i === 0) {
        rows[0].push(j);
        continue;
      }
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, rows[i - 2][j - 2] + 1);
      rows[i].push(d);
    }
  }
  return rows[a.length][b.length];
}

/** The candidate `word` is the start of (the shortest one), or else the one fewest typing slips away: one slip
    for a short word, two from five letters on. Nothing close enough gives undefined, and so does a word that
    already is a candidate. Earlier candidates win ties. */
export function closest(word: string, candidates: string[]): string | undefined {
  const w = norm(word.trim());
  if (!w) return undefined;
  const allowed = w.length <= 4 ? 1 : 2;
  let best: string | undefined;
  let bestScore = Infinity;
  for (const c of candidates) {
    const n = norm(c);
    if (!n) continue;
    if (n === w) return undefined;
    let score: number;
    if (n.startsWith(w)) score = (n.length - w.length) / 100;
    else {
      // a different first letter and a different length is a different word, not a slip of the hand
      if (Math.abs(n.length - w.length) > allowed) continue;
      const d = slips(w, n);
      if (d > allowed) continue;
      score = d;
    }
    if (score < bestScore) {
      best = c;
      bestScore = score;
    }
  }
  return best;
}
