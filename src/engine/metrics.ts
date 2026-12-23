import { bootstrapCi, mean, percentile } from '../core/scoring/stats.js';
import type { SampleBatch } from './store/run-store.js';

export interface Interval {
  low: number;
  high: number;
}

/** Everything measured for one contender. Undefined = not measured. */
export interface ContenderMetrics {
  p95_latency_ms?: number;
  throughput_ops_sec?: number;
  heap_mb?: number;
  bundle_kb?: number;
  cognitive_complexity?: number;
  sonar_issues?: number;
  ci: Record<string, Interval>;
  perScenario: Record<string, { runs: number; p95Ms: number; meanMs: number; ci: Interval }>;
}

export const BOOTSTRAP = { iterations: 400, confidence: 0.95 } as const;

const p95 = (xs: number[]): number => percentile(xs, 95);

export function groupByScenario(batches: readonly SampleBatch[]): Map<string, SampleBatch[]> {
  const map = new Map<string, SampleBatch[]>();
  for (const b of batches) map.set(b.scenario, [...(map.get(b.scenario) ?? []), b]);
  return map;
}

export function samplesOf(batches: readonly SampleBatch[]): number[] {
  return batches.flatMap((b) => b.samplesMs);
}

/** Bootstrap 95% CI of the p95 for one scenario's samples (seeded, so reruns give the same numbers). */
export function p95Interval(samples: number[], seed: number): { point: number; ci: Interval } {
  const r = bootstrapCi(samples, p95, { iterations: BOOTSTRAP.iterations, seed, confidence: BOOTSTRAP.confidence });
  return { point: r.point, ci: { low: r.low, high: r.high } };
}

/** CI width as a percentage of the point estimate (0 when the point is 0). */
export function ciWidthPct(point: number, ci: Interval): number {
  return point === 0 ? 0 : ((ci.high - ci.low) / point) * 100;
}

export interface MetricInputs {
  batches: readonly SampleBatch[];
  bundleKb?: number;
  cognitiveComplexity?: number;
  sonarIssues?: number;
}

/**
 * Turns raw samples and gate results into the decision's metrics.
 * p95_latency_ms is the mean over scenarios of each scenario's p95; its CI is the mean of the
 * per-scenario bootstrap bounds.
 */
export function computeMetrics(input: MetricInputs): ContenderMetrics {
  const out: ContenderMetrics = { ci: {}, perScenario: {} };
  const byScenario = groupByScenario(input.batches);
  let seed = 1;
  const p95s: number[] = [];
  const lows: number[] = [];
  const highs: number[] = [];
  const throughputs: number[] = [];
  for (const [scenario, batches] of byScenario) {
    const samples = samplesOf(batches);
    const { point, ci } = p95Interval(samples, seed++);
    const meanMs = mean(samples);
    out.perScenario[scenario] = { runs: samples.length, p95Ms: point, meanMs, ci };
    p95s.push(point);
    lows.push(ci.low);
    highs.push(ci.high);
    const ops = batches[0]?.opsPerRun ?? 1;
    if (meanMs > 0) throughputs.push(ops / (meanMs / 1000));
  }
  if (p95s.length > 0) {
    out.p95_latency_ms = mean(p95s);
    out.ci.p95_latency_ms = { low: mean(lows), high: mean(highs) };
    out.heap_mb = Math.max(...input.batches.map((b) => b.heapUsedMb));
  }
  if (throughputs.length > 0) out.throughput_ops_sec = mean(throughputs);
  if (input.bundleKb !== undefined) out.bundle_kb = input.bundleKb;
  if (input.cognitiveComplexity !== undefined) out.cognitive_complexity = input.cognitiveComplexity;
  if (input.sonarIssues !== undefined) out.sonar_issues = input.sonarIssues;
  return out;
}

export function metricValue(m: ContenderMetrics, metric: string): number | undefined {
  const value = (m as unknown as Record<string, unknown>)[metric];
  return typeof value === 'number' ? value : undefined;
}

/**
 * Criteria whose metric is missing for some contender are dropped and the remaining weights are
 * scaled back to 100, so the verdict never scores a contender on a number nobody measured.
 */
export function usableCriteria<T extends { metric: string; weight: number }>(
  criteria: readonly T[],
  metrics: readonly ContenderMetrics[],
): { criteria: T[]; dropped: T[] } {
  const usable = criteria.filter((c) => metrics.every((m) => metricValue(m, c.metric) !== undefined));
  const dropped = criteria.filter((c) => !usable.includes(c));
  const total = usable.reduce((s, c) => s + c.weight, 0);
  const scaled = total === 0 ? [] : usable.map((c) => ({ ...c, weight: (c.weight * 100) / total }));
  return { criteria: scaled, dropped };
}
