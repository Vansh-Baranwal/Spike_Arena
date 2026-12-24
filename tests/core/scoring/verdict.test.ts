import { describe, it, expect } from 'vitest';
import { decide } from '../../../src/core/scoring/verdict.js';

describe('decide', () => {
  const criteria = [
    { metric: 'p95_latency_ms', weight: 35, direction: 'lower' as const },
    { metric: 'heap_mb', weight: 15, direction: 'lower' as const },
    { metric: 'bundle_kb', weight: 20, direction: 'lower' as const },
    { metric: 'cognitive_complexity', weight: 15, direction: 'lower' as const },
    { metric: 'sonar_issues', weight: 15, direction: 'lower' as const },
  ];

  const minScoreMargin = 8;

  it('returns NO_QUALIFIED_OPTION when all disqualified', () => {
    const contenders = [
      { id: 'a', qualified: false as const, disqualifiedReason: 'Build failed' },
      { id: 'b', qualified: false as const, disqualifiedReason: 'Tests failed' },
    ];
    const result = decide({ criteria, contenders, minScoreMargin });
    expect(result.kind).toBe('NO_QUALIFIED_OPTION');
    expect(result.winner).toBeUndefined();
    expect(result.reasons).toContain('a: Build failed');
    expect(result.reasons).toContain('b: Tests failed');
  });

  it('does not crown the only qualified contender', () => {
    const contenders = [
      { id: 'a', qualified: true as const, metrics: { p95_latency_ms: 100, heap_mb: 50, bundle_kb: 200, cognitive_complexity: 10, sonar_issues: 0 } },
      { id: 'b', qualified: false as const, disqualifiedReason: 'Build failed' },
    ];
    const result = decide({ criteria, contenders, minScoreMargin });
    expect(result.kind).toBe('UNCONTESTED');
    expect(result.winner).toBeUndefined();
    expect(result.candidate).toBe('a');
    expect(result.scores).toEqual([]);
    expect(result.reasons[0]).toContain('a is the only qualified option');
    expect(result.reasons).toContain('b: Build failed');
  });

  it('is INCONCLUSIVE when nothing qualified and an option was never tested', () => {
    const contenders = [
      { id: 'a', qualified: false as const, disqualifiedReason: 'no finished implementation', untested: true },
      { id: 'b', qualified: false as const, disqualifiedReason: 'Tests failed' },
    ];
    expect(decide({ criteria, contenders, minScoreMargin }).kind).toBe('INCONCLUSIVE');
  });

  it('says which options are missing from a comparison', () => {
    const m = { p95_latency_ms: 100, heap_mb: 50, bundle_kb: 200, cognitive_complexity: 10, sonar_issues: 0 };
    const contenders = [
      { id: 'a', qualified: true as const, metrics: m },
      { id: 'b', qualified: true as const, metrics: m },
      { id: 'c', qualified: false as const, disqualifiedReason: 'timeout', untested: true },
    ];
    expect(decide({ criteria, contenders, minScoreMargin }).reasons.at(-1)).toBe('not compared, never built: c');
  });

  it('returns WINNER when top leads by margin and CIs separate', () => {
    const contenders = [
      { 
        id: 'a', 
        qualified: true as const, 
        metrics: { p95_latency_ms: 100, heap_mb: 50, bundle_kb: 200, cognitive_complexity: 10, sonar_issues: 0 },
        ci: { p95_latency_ms: { low: 95, high: 105 } }
      },
      { 
        id: 'b', 
        qualified: true as const, 
        metrics: { p95_latency_ms: 200, heap_mb: 60, bundle_kb: 250, cognitive_complexity: 15, sonar_issues: 5 },
        ci: { p95_latency_ms: { low: 190, high: 210 } }
      },
    ];
    const result = decide({ criteria, contenders, minScoreMargin });
    expect(result.kind).toBe('WINNER');
    expect(result.winner).toBe('a');
    expect(result.reasons.some(r => r.includes('CIs on heaviest metric') && r.includes('do not overlap'))).toBe(true);
  });

  it('returns TOO_CLOSE_TO_CALL when CIs overlap on heaviest metric', () => {
    const contenders = [
      { 
        id: 'a', 
        qualified: true as const, 
        metrics: { p95_latency_ms: 100, heap_mb: 50, bundle_kb: 200, cognitive_complexity: 10, sonar_issues: 0 },
        ci: { p95_latency_ms: { low: 95, high: 150 } }
      },
      { 
        id: 'b', 
        qualified: true as const, 
        metrics: { p95_latency_ms: 140, heap_mb: 60, bundle_kb: 250, cognitive_complexity: 15, sonar_issues: 5 },
        ci: { p95_latency_ms: { low: 130, high: 150 } }
      },
    ];
    const result = decide({ criteria, contenders, minScoreMargin });
    expect(result.kind).toBe('TOO_CLOSE_TO_CALL');
    expect(result.winner).toBeUndefined();
    expect(result.reasons.some(r => r.includes('overlap'))).toBe(true);
  });

  it('returns TOO_CLOSE_TO_CALL when CI missing for heaviest metric', () => {
    const contenders = [
      { 
        id: 'a', 
        qualified: true as const, 
        metrics: { p95_latency_ms: 100, heap_mb: 50, bundle_kb: 200, cognitive_complexity: 10, sonar_issues: 0 },
        // no ci
      },
      { 
        id: 'b', 
        qualified: true as const, 
        metrics: { p95_latency_ms: 200, heap_mb: 60, bundle_kb: 250, cognitive_complexity: 15, sonar_issues: 5 },
        ci: { p95_latency_ms: { low: 190, high: 210 } }
      },
    ];
    const result = decide({ criteria, contenders, minScoreMargin });
    expect(result.kind).toBe('TOO_CLOSE_TO_CALL');
    expect(result.reasons.some(r => r.includes('Missing CI data'))).toBe(true);
  });

  it('returns TOO_CLOSE_TO_CALL when score difference less than margin', () => {
    const contenders = [
      { 
        id: 'a', 
        qualified: true as const, 
        metrics: { p95_latency_ms: 100, heap_mb: 50, bundle_kb: 200, cognitive_complexity: 10, sonar_issues: 0 },
        ci: { p95_latency_ms: { low: 95, high: 105 } }
      },
      { 
        id: 'b', 
        qualified: true as const, 
        metrics: { p95_latency_ms: 102, heap_mb: 51, bundle_kb: 204, cognitive_complexity: 10, sonar_issues: 0 },
        ci: { p95_latency_ms: { low: 97, high: 107 } }
      },
    ];
    const result = decide({ criteria, contenders, minScoreMargin });
    expect(result.kind).toBe('TOO_CLOSE_TO_CALL');
    expect(result.reasons.some(r => r.includes('<') && r.includes('8'))).toBe(true);
  });

  it('computes scores correctly with all equal metrics', () => {
    const contenders = [
      { 
        id: 'a', 
        qualified: true as const, 
        metrics: { p95_latency_ms: 100, heap_mb: 50, bundle_kb: 200, cognitive_complexity: 10, sonar_issues: 0 },
        ci: { p95_latency_ms: { low: 95, high: 105 } }
      },
      { 
        id: 'b', 
        qualified: true as const, 
        metrics: { p95_latency_ms: 100, heap_mb: 50, bundle_kb: 200, cognitive_complexity: 10, sonar_issues: 0 },
        ci: { p95_latency_ms: { low: 95, high: 105 } }
      },
    ];
    const result = decide({ criteria, contenders, minScoreMargin });
    expect(result.scores[0]!.total).toBe(100);
    expect(result.scores[1]!.total).toBe(100);
  });

  it('returns scores for all qualified contenders', () => {
    const contenders = [
      { 
        id: 'a', 
        qualified: true as const, 
        metrics: { p95_latency_ms: 100, heap_mb: 50, bundle_kb: 200, cognitive_complexity: 10, sonar_issues: 0 },
        ci: { p95_latency_ms: { low: 95, high: 105 } }
      },
      { 
        id: 'b', 
        qualified: true as const, 
        metrics: { p95_latency_ms: 200, heap_mb: 60, bundle_kb: 250, cognitive_complexity: 15, sonar_issues: 5 },
        ci: { p95_latency_ms: { low: 190, high: 210 } }
      },
      { 
        id: 'c', 
        qualified: true as const, 
        metrics: { p95_latency_ms: 300, heap_mb: 70, bundle_kb: 300, cognitive_complexity: 20, sonar_issues: 10 },
        ci: { p95_latency_ms: { low: 290, high: 310 } }
      },
    ];
    const result = decide({ criteria, contenders, minScoreMargin });
    expect(result.scores).toHaveLength(3);
    expect(result.scores[0]!.id).toBe('a');
    expect(result.scores[1]!.id).toBe('b');
    expect(result.scores[2]!.id).toBe('c');
    expect(result.scores[0]!.total).toBeGreaterThan(result.scores[1]!.total);
    expect(result.scores[1]!.total).toBeGreaterThan(result.scores[2]!.total);
  });

  it('includes per-metric breakdown in scores', () => {
    const contenders = [
      { 
        id: 'a', 
        qualified: true as const, 
        metrics: { p95_latency_ms: 100, heap_mb: 50, bundle_kb: 200, cognitive_complexity: 10, sonar_issues: 0 },
        ci: { p95_latency_ms: { low: 95, high: 105 } }
      },
      { 
        id: 'b', 
        qualified: true as const, 
        metrics: { p95_latency_ms: 200, heap_mb: 60, bundle_kb: 250, cognitive_complexity: 15, sonar_issues: 5 },
        ci: { p95_latency_ms: { low: 190, high: 210 } }
      },
    ];
    const result = decide({ criteria, contenders, minScoreMargin });
    expect(result.scores[0]!.perMetric).toHaveProperty('p95_latency_ms');
    expect(result.scores[0]!.perMetric).toHaveProperty('heap_mb');
    expect(result.scores[0]!.perMetric).toHaveProperty('bundle_kb');
    expect(result.scores[0]!.perMetric).toHaveProperty('cognitive_complexity');
    expect(result.scores[0]!.perMetric).toHaveProperty('sonar_issues');
  });

  it('handles mixed qualified and disqualified', () => {
    const contenders = [
      { 
        id: 'a', 
        qualified: true as const, 
        metrics: { p95_latency_ms: 100, heap_mb: 50, bundle_kb: 200, cognitive_complexity: 10, sonar_issues: 0 },
        ci: { p95_latency_ms: { low: 95, high: 105 } }
      },
      { 
        id: 'b', 
        qualified: true as const, 
        metrics: { p95_latency_ms: 200, heap_mb: 60, bundle_kb: 250, cognitive_complexity: 15, sonar_issues: 5 },
        ci: { p95_latency_ms: { low: 190, high: 210 } }
      },
      { id: 'c', qualified: false as const, disqualifiedReason: 'Build failed' },
    ];
    const result = decide({ criteria, contenders, minScoreMargin });
    expect(result.kind).toBe('WINNER');
    expect(result.scores).toHaveLength(2);
  });
});