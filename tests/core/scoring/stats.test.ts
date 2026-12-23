import { describe, it, expect } from 'vitest';
import { mean, percentile, mulberry32, bootstrapCi } from '../../../src/core/scoring/stats.js';

describe('mean', () => {
  it('computes mean of array', () => {
    expect(mean([1, 2, 3, 4, 5])).toBe(3);
  });

  it('handles single element', () => {
    expect(mean([42])).toBe(42);
  });

  it('returns 0 for empty array', () => {
    expect(mean([])).toBe(0);
  });

  it('handles negative numbers', () => {
    expect(mean([-1, -2, -3])).toBe(-2);
  });

  it('handles floating point', () => {
    expect(mean([1.5, 2.5, 3.0])).toBeCloseTo(2.333, 3);
  });
});

describe('percentile', () => {
  it('computes median (50th percentile)', () => {
    expect(percentile([1, 2, 3, 4, 5], 50)).toBe(3);
  });

  it('computes 0th percentile (min)', () => {
    expect(percentile([1, 2, 3, 4, 5], 0)).toBe(1);
  });

  it('computes 100th percentile (max)', () => {
    expect(percentile([1, 2, 3, 4, 5], 100)).toBe(5);
  });

  it('interpolates for non-integer indices', () => {
    // For [1, 2, 3, 4], 25th percentile index = 0.25 * 3 = 0.75
    // lower=0, upper=1, weight=0.75 -> 1 * 0.25 + 2 * 0.75 = 1.75
    expect(percentile([1, 2, 3, 4], 25)).toBe(1.75);
  });

  it('handles single element', () => {
    expect(percentile([42], 50)).toBe(42);
  });

  it('returns 0 for empty array', () => {
    expect(percentile([], 50)).toBe(0);
  });

  it('handles unsorted input', () => {
    expect(percentile([5, 1, 3, 2, 4], 50)).toBe(3);
  });
});

describe('mulberry32', () => {
  it('produces deterministic sequence for same seed', () => {
    const rng1 = mulberry32(12345);
    const rng2 = mulberry32(12345);
    for (let i = 0; i < 100; i++) {
      expect(rng1()).toBe(rng2());
    }
  });

  it('produces different sequences for different seeds', () => {
    const rng1 = mulberry32(12345);
    const rng2 = mulberry32(54321);
    let different = false;
    for (let i = 0; i < 10; i++) {
      if (rng1() !== rng2()) {
        different = true;
        break;
      }
    }
    expect(different).toBe(true);
  });

  it('produces values in [0, 1)', () => {
    const rng = mulberry32(12345);
    for (let i = 0; i < 1000; i++) {
      const val = rng();
      expect(val).toBeGreaterThanOrEqual(0);
      expect(val).toBeLessThan(1);
    }
  });
});

describe('bootstrapCi', () => {
  it('computes CI for mean', () => {
    const samples = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const result = bootstrapCi(samples, mean, { iterations: 1000, seed: 42, confidence: 0.95 });
    expect(result.point).toBeCloseTo(5.5, 1);
    expect(result.low).toBeLessThan(result.point);
    expect(result.high).toBeGreaterThan(result.point);
  });

  it('handles single sample', () => {
    const result = bootstrapCi([42], mean, { iterations: 1000, seed: 42, confidence: 0.95 });
    expect(result.point).toBe(42);
    expect(result.low).toBe(42);
    expect(result.high).toBe(42);
  });

  it('handles empty samples', () => {
    const result = bootstrapCi([], mean, { iterations: 1000, seed: 42, confidence: 0.95 });
    expect(result.point).toBe(0);
    expect(result.low).toBe(0);
    expect(result.high).toBe(0);
  });

  it('is deterministic for same seed', () => {
    const samples = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const result1 = bootstrapCi(samples, mean, { iterations: 1000, seed: 42, confidence: 0.95 });
    const result2 = bootstrapCi(samples, mean, { iterations: 1000, seed: 42, confidence: 0.95 });
    expect(result1.low).toBe(result2.low);
    expect(result1.high).toBe(result2.high);
    expect(result1.point).toBe(result2.point);
  });

  it('computes CI for percentile', () => {
    const samples = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    const p95 = (xs: number[]) => percentile(xs, 95);
    const result = bootstrapCi(samples, p95, { iterations: 1000, seed: 42, confidence: 0.95 });
    expect(result.point).toBeCloseTo(95.5, 1);
  });

  it('uses different confidence levels', () => {
    const samples = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const result95 = bootstrapCi(samples, mean, { iterations: 1000, seed: 42, confidence: 0.95 });
    const result99 = bootstrapCi(samples, mean, { iterations: 1000, seed: 42, confidence: 0.99 });
    // 99% CI should be wider
    expect(result99.high - result99.low).toBeGreaterThanOrEqual(result95.high - result95.low);
  });
});