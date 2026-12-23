import { describe, it, expect } from 'vitest';
import { normalise } from '../../../src/core/scoring/normalise.js';

describe('normalise (ratio to best)', () => {
  it('scores lower-is-better metrics relative to the smallest value', () => {
    const result = normalise({ a: 10, b: 20, c: 40 }, 'lower');
    expect(result.a).toBe(100);
    expect(result.b).toBe(50);
    expect(result.c).toBe(25);
  });

  it('scores higher-is-better metrics relative to the largest value', () => {
    const result = normalise({ a: 10, b: 20, c: 40 }, 'higher');
    expect(result.a).toBe(25);
    expect(result.b).toBe(50);
    expect(result.c).toBe(100);
  });

  it('keeps small differences small', () => {
    const result = normalise({ a: 100, b: 110 }, 'lower');
    expect(result.a).toBe(100);
    expect(result.b).toBeCloseTo(90.909, 2);
  });

  it('gives everyone 100 when all values are equal', () => {
    expect(normalise({ a: 7, b: 7 }, 'lower')).toEqual({ a: 100, b: 100 });
    expect(normalise({ a: 7, b: 7 }, 'higher')).toEqual({ a: 100, b: 100 });
  });

  it('treats a zero best lower value as a count', () => {
    const result = normalise({ a: 0, b: 1, c: 3 }, 'lower');
    expect(result.a).toBe(100);
    expect(result.b).toBe(50);
    expect(result.c).toBe(25);
  });

  it('handles all zeros for higher-is-better', () => {
    expect(normalise({ a: 0, b: 0 }, 'higher')).toEqual({ a: 100, b: 100 });
  });

  it('scores zero for a zero value when higher is better', () => {
    expect(normalise({ a: 0, b: 50 }, 'higher')).toEqual({ a: 0, b: 100 });
  });

  it('returns an empty object for empty input', () => {
    expect(normalise({}, 'lower')).toEqual({});
  });

  it('rejects negative and non-finite values', () => {
    expect(() => normalise({ a: -1, b: 2 }, 'lower')).toThrow(RangeError);
    expect(() => normalise({ a: Number.NaN }, 'higher')).toThrow(/finite/);
    expect(() => normalise({ a: Number.POSITIVE_INFINITY }, 'lower')).toThrow(RangeError);
  });

  it('keeps scores within 0..100', () => {
    const result = normalise({ a: 0.001, b: 1000 }, 'lower');
    for (const v of Object.values(result)) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(100);
    }
  });
});
