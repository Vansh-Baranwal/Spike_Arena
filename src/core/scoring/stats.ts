/**
 * Computes the arithmetic mean of an array of numbers.
 */
export function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

/**
 * Computes the percentile using linear interpolation.
 * @param values - Array of numbers (will be sorted internally)
 * @param p - Percentile (0-100)
 * @returns The interpolated percentile value
 */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  if (p <= 0) return Math.min(...values);
  if (p >= 100) return Math.max(...values);
  
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  const index = (p / 100) * (n - 1);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  
  const lowerVal = sorted[lower] ?? 0;
  const upperVal = sorted[upper] ?? 0;
  
  if (lower === upper) {
    return lowerVal;
  }
  
  const weight = index - lower;
  return lowerVal * (1 - weight) + upperVal * weight;
}

/**
 * Mulberry32 pseudo-random number generator.
 * Deterministic for a given seed.
 */
export function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Configuration for bootstrap confidence interval.
 */
export interface BootstrapConfig {
  iterations: number;
  seed: number;
  confidence: number; // e.g., 0.95 for 95% CI
}

/**
 * Result of bootstrap confidence interval computation.
 */
export interface BootstrapCIResult {
  low: number;
  high: number;
  point: number;
}

/**
 * Computes a bootstrap confidence interval for a given statistic.
 * @param samples - Array of sample values
 * @param stat - Statistic function to compute (e.g., mean, (xs) => percentile(xs, 95))
 * @param config - Bootstrap configuration
 * @returns Object with low, high, and point estimate
 */
export function bootstrapCi(
  samples: number[],
  stat: (xs: number[]) => number,
  config: BootstrapConfig
): BootstrapCIResult {
  if (samples.length === 0) {
    return { low: 0, high: 0, point: 0 };
  }
  
  if (samples.length === 1) {
    const point = stat(samples);
    return { low: point, high: point, point };
  }
  
  const point = stat(samples);
  const rng = mulberry32(config.seed);
  const n = samples.length;
  const bootstrapStats: number[] = [];
  
  for (let i = 0; i < config.iterations; i++) {
    const resampled: number[] = [];
    for (let j = 0; j < n; j++) {
      const idx = Math.floor(rng() * n);
      resampled.push(samples[idx]!);
    }
    bootstrapStats.push(stat(resampled));
  }
  
  const alpha = (1 - config.confidence) / 2;
  const lowerPct = alpha * 100;
  const upperPct = (1 - alpha) * 100;
  
  const low = percentile(bootstrapStats, lowerPct);
  const high = percentile(bootstrapStats, upperPct);
  
  return {
    low: low ?? 0,
    high: high ?? 0,
    point: point ?? 0,
  };
}