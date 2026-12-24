import type { AttemptEvidence, ContenderEvidence } from '../core/report/evidence.js';
import { metricValue, type ContenderMetrics } from './metrics.js';
import type { ContenderRecord } from './store/run-store.js';

const METRICS = ['p95_latency_ms', 'throughput_ops_sec', 'heap_mb', 'bundle_kb', 'cognitive_complexity', 'sonar_issues'] as const;

export function toContenderEvidence(brief: string, c: ContenderRecord, m: ContenderMetrics | undefined): ContenderEvidence {
  const metrics: Record<string, number> = {};
  if (m) {
    for (const key of METRICS) {
      const v = metricValue(m, key);
      if (v !== undefined) metrics[key] = v;
    }
  }
  const ev: ContenderEvidence = {
    id: c.id,
    brief,
    qualified: c.state === 'DONE' && m !== undefined && Object.keys(m.perScenario).length > 0,
    branch: c.branch,
    attempts: c.builds.map(toAttempt),
    metrics,
    ci: m?.ci ?? {},
    perScenario: m?.perScenario ?? {},
    benchErrors: c.benchErrors,
  };
  if (c.disqualifiedReason) ev.disqualifiedReason = c.disqualifiedReason;
  if (c.untested) ev.untested = true;
  if (c.pr) ev.pullRequest = c.pr;
  if (c.commitSha) ev.commitSha = c.commitSha;
  if (c.gate) {
    ev.gate = {
      status: c.gate.status,
      issues: c.gate.issues.length,
      conditions: c.gate.conditions.map((x) => {
        const cond: { metric: string; status: string; actual?: string } = { metric: x.metric, status: x.status };
        if (x.actual !== undefined) cond.actual = x.actual;
        return cond;
      }),
      link: c.gate.rawRef,
    };
  }
  return ev;
}

function toAttempt(b: ContenderRecord['builds'][number]): AttemptEvidence {
  const checks: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(b.checks)) checks[k] = v.ok;
  const a: AttemptEvidence = {
    attempt: b.attempt,
    model: b.model,
    exitCode: b.exitCode,
    timedOut: b.timedOut,
    durationSec: Math.round(b.durationMs / 1000),
    checks,
  };
  if (b.costUsd !== undefined) a.costUsd = b.costUsd;
  if (b.inputTokens !== undefined) a.inputTokens = b.inputTokens;
  if (b.outputTokens !== undefined) a.outputTokens = b.outputTokens;
  if (b.failure) a.failure = b.failure.slice(0, 1500);
  return a;
}
