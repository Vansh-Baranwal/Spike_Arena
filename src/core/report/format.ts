import type { ContenderEvidence, Evidence } from './evidence.js';

/** Formats a number with sensible precision for a report (no invented precision). */
export function fmt(n: number | undefined, digits = 3): string {
  if (n === undefined || !Number.isFinite(n)) return 'n/a';
  if (n === 0) return '0';
  const abs = Math.abs(n);
  if (abs >= 1000) return Math.round(n).toLocaleString('en-US');
  if (abs >= 10) return n.toFixed(1);
  return Number(n.toPrecision(digits)).toString();
}

export const METRIC_LABELS: Record<string, string> = {
  p95_latency_ms: 'p95 latency (ms)',
  throughput_ops_sec: 'throughput (ops/s)',
  heap_mb: 'heap (MB)',
  bundle_kb: 'bundle (KB)',
  cognitive_complexity: 'cognitive complexity',
  sonar_issues: 'Sonar issues',
};

export const label = (metric: string): string => METRIC_LABELS[metric] ?? metric;

export function scoreOf(e: Evidence, id: string): number | undefined {
  return e.verdict.scores.find((s) => s.id === id)?.total;
}

export function ranked(e: Evidence): ContenderEvidence[] {
  const key = (c: ContenderEvidence): number => scoreOf(e, c.id) ?? (c.qualified ? -1 : -2);
  return [...e.contenders].sort((a, b) => key(b) - key(a));
}

/** Margin in points between #1 and #2, when at least two contenders were scored. */
export function margin(e: Evidence): number | undefined {
  const [a, b] = [...e.verdict.scores].sort((x, y) => y.total - x.total);
  return a && b ? a.total - b.total : undefined;
}

export function totalAttempts(e: Evidence): number {
  return e.contenders.reduce((s, c) => s + c.attempts.length, 0);
}

export function totalCost(e: Evidence): number {
  return e.contenders.reduce((s, c) => s + c.attempts.reduce((t, a) => t + (a.costUsd ?? 0), 0), 0);
}

export function heaviest(e: Evidence): string | undefined {
  return [...e.scoring.usedCriteria].sort((a, b) => b.weight - a.weight)[0]?.metric;
}

export function verdictLabel(kind: Evidence['verdict']['kind']): string {
  return VERDICT_LABELS[kind];
}

const VERDICT_LABELS: Record<Evidence['verdict']['kind'], string> = {
  WINNER: 'WINNER',
  UNCONTESTED: 'ONLY ONE OPTION QUALIFIED',
  TOO_CLOSE_TO_CALL: 'TOO CLOSE TO CALL',
  NO_QUALIFIED_OPTION: 'NO QUALIFIED OPTION',
  INCONCLUSIVE: 'INCONCLUSIVE',
};

/** Why an option is out: it failed on its merits, or it was never tested. */
export function outLabel(c: ContenderEvidence): string {
  return `${c.untested ? 'Not tested' : 'Disqualified'}: ${c.disqualifiedReason ?? 'did not qualify'}`;
}

/** Makes free text safe inside a Markdown table cell. */
export function cell(text: string): string {
  return text.replace(/\s*\r?\n\s*/g, ' ').replace(/\|/g, '\\|');
}

/** Honest limits of each benchmark seam. */
export function limitsFor(seam: string): string[] {
  const common = [
    'Runs on one machine, in one Node version; other hardware can rank options differently.',
    'Micro-benchmarks in a warm process; cold start, GC pauses over hours and real traffic shapes are not measured.',
    'Maintainability is judged only by SonarQube measures (issues, cognitive complexity), not by a human review.',
  ];
  const bySeam: Record<string, string> = {
    validation: 'Validation inputs are synthetic orders; very deep or hostile payloads are not covered.',
    cache: 'Cache scenarios are single-threaded and in-process; memory per entry and TTL behaviour are not measured.',
    dates: 'Date scenarios use a fixed set of time zones and patterns; locale coverage and DST edge cases beyond the tests are not measured.',
  };
  const extra = bySeam[seam];
  return extra ? [...common, extra] : common;
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
