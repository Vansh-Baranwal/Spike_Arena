import type { RunData } from './data.js';

export const escape = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const words = (s: string): string => s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
export const ms = (v: number): string => `${v >= 10 ? Math.round(v) : v.toFixed(1)} ms`;

const METRICS: Record<string, { name: string; show: (v: number) => string }> = {
  p95_latency_ms: { name: 'Speed', show: ms },
  throughput_ops_sec: { name: 'Throughput', show: (v) => `${Intl.NumberFormat('en', { notation: 'compact' }).format(v)}/s` },
  bundle_kb: { name: 'Size', show: (v) => `${v} KB` },
  heap_mb: { name: 'Memory', show: (v) => `${v.toFixed(1)} MB` },
  cognitive_complexity: { name: 'Simplicity', show: (v) => `${v} complexity` },
  sonar_issues: { name: 'Cleanliness', show: (v) => `${v} issue${v === 1 ? '' : 's'}` },
};
export const metric = (m: string): { name: string; show: (v: number) => string } => METRICS[m] ?? { name: words(m), show: String };

/** The judge's marks, weighed the visitor's way. */
export function score(run: RunData, weights: Record<string, number>): number[] {
  const sum = run.criteria.reduce((s, c) => s + (weights[c.metric] ?? 0), 0) || 1;
  return run.contenders.map((c) => run.criteria.reduce((s, { metric: m }) => s + ((c.marks[m] ?? 0) * (weights[m] ?? 0)) / sum, 0));
}
