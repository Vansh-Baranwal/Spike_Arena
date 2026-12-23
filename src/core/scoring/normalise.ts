/**
 * Normalises metric values to a 0-100 scale, relative to the best value.
 *
 * Ratio scaling keeps the size of a difference: a contender 10% slower than the best
 * scores about 91, not 0. (Min-max scaling would turn any gap, however small, into 100 vs 0.)
 *
 * - lower is better:  score = 100 * best / value          (best = smallest value)
 * - higher is better: score = 100 * value / best          (best = largest value)
 * - when the best "lower" value is 0 (e.g. zero Sonar issues), others score 100 / (1 + value),
 *   which treats the metric as a count.
 * - if every value is equal, everyone scores 100.
 *
 * Metric values must be finite and >= 0; anything else throws, because the scale is undefined.
 */
export function normalise(
  values: Record<string, number>,
  direction: 'lower' | 'higher'
): Record<string, number> {
  const entries = Object.entries(values);
  if (entries.length === 0) return {};

  for (const [id, value] of entries) {
    if (!Number.isFinite(value) || value < 0) {
      throw new RangeError(`metric value for "${id}" must be a finite number >= 0, got ${value}`);
    }
  }

  const nums = entries.map(([, v]) => v);
  const best = direction === 'lower' ? Math.min(...nums) : Math.max(...nums);
  const result: Record<string, number> = {};
  for (const [id, value] of entries) {
    result[id] = clamp(scoreOne(value, best, direction));
  }
  return result;
}

function scoreOne(value: number, best: number, direction: 'lower' | 'higher'): number {
  if (value === best) return 100;
  if (direction === 'higher') return (100 * value) / best; // best > value >= 0, so best > 0
  if (best === 0) return 100 / (1 + value);
  return (100 * best) / value;
}

function clamp(n: number): number {
  return Math.max(0, Math.min(100, n));
}
