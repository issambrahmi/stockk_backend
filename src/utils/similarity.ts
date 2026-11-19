/**
 * Lightweight, dependency-free string matching for comparing bill product
 * names against stock designations. Handles French/Arabic text by stripping
 * accents/diacritics and normalising case & whitespace.
 */

/** lowercase, strip accents/diacritics, drop punctuation, collapse spaces */
export function normalize(input: string): string {
  return String(input ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f\u064b-\u065f\u0670]/g, '') // latin + arabic diacritics
    .replace(/[^a-z0-9\u0600-\u06ff\s]/g, ' ')          // keep letters/digits/arabic/space
    .replace(/\s+/g, ' ')
    .trim();
}

/** character-bigram set for the Dice coefficient */
function bigrams(s: string): Map<string, number> {
  const map = new Map<string, number>();
  const clean = s.replace(/\s+/g, '');
  for (let i = 0; i < clean.length - 1; i++) {
    const bg = clean.slice(i, i + 2);
    map.set(bg, (map.get(bg) || 0) + 1);
  }
  return map;
}

/**
 * Sørensen–Dice coefficient over character bigrams → 0..1.
 * Good for typos, plurals, small edits. Single-char strings fall back to
 * exact equality.
 */
export function diceCoefficient(a: string, b: string): number {
  const na = normalize(a);
  const nb = normalize(b);
  if (!na.length || !nb.length) return 0;
  if (na === nb) return 1;
  if (na.replace(/\s+/g, '').length < 2 || nb.replace(/\s+/g, '').length < 2) {
    return na === nb ? 1 : 0;
  }

  const A = bigrams(na);
  const B = bigrams(nb);
  let overlap = 0;
  let sizeA = 0;
  let sizeB = 0;
  for (const c of A.values()) sizeA += c;
  for (const c of B.values()) sizeB += c;
  for (const [bg, countA] of A) {
    const countB = B.get(bg);
    if (countB) overlap += Math.min(countA, countB);
  }
  return (2 * overlap) / (sizeA + sizeB);
}

/**
 * Similarity in 0..1 combining Dice with a containment boost — so
 * "coca cola" vs "coca cola 1.5L" scores high even though extra tokens
 * drag the raw Dice score down. Containment only counts when the shorter
 * string is long enough to be meaningful (avoids "a" matching "banana").
 */
export function similarity(a: string, b: string): number {
  const na = normalize(a);
  const nb = normalize(b);
  if (!na.length || !nb.length) return 0;

  let score = diceCoefficient(na, nb);

  const shorter = na.length <= nb.length ? na : nb;
  const longer = na.length <= nb.length ? nb : na;
  if (shorter.length >= 4 && longer.includes(shorter)) {
    score = Math.max(score, 0.9);
  }
  return score;
}

export interface Candidate {
  id: number;
  designation: string;
  [key: string]: any;
}

export interface BestMatch<T extends Candidate = Candidate> {
  match: T | null;
  score: number;
}

/**
 * Return the best-scoring candidate for `name`, or null match if nothing
 * clears `threshold` (default 0.8 = "80% looks like one of my products").
 */
export function findBestMatch<T extends Candidate>(
  name: string,
  candidates: T[],
  threshold = 0.8,
): BestMatch<T> {
  let best: T | null = null;
  let bestScore = 0;
  for (const cand of candidates) {
    const s = similarity(name, cand.designation);
    if (s > bestScore) {
      bestScore = s;
      best = cand;
    }
  }
  return bestScore >= threshold
    ? { match: best, score: bestScore }
    : { match: null, score: bestScore };
}
