import type { ContenderEvidence, Evidence } from '../../src/core/report/evidence.js';

export function contender(id: string, over: Partial<ContenderEvidence> = {}): ContenderEvidence {
  return {
    id,
    brief: `Implement it with ${id}.`,
    qualified: true,
    branch: `arena/run/d/${id}`,
    pullRequest: '7',
    attempts: [{ attempt: 1, model: 'nvidia/nemotron', exitCode: 0, timedOut: false, durationSec: 300, costUsd: 0.01, checks: { install: true, contract: true } }],
    gate: { status: 'OK', issues: 0, conditions: [], link: 'https://sonarcloud.io/x' },
    metrics: { p95_latency_ms: 1.5, heap_mb: 10, bundle_kb: 12 },
    ci: { p95_latency_ms: { low: 1.4, high: 1.6 } },
    perScenario: { s1: { runs: 200, p95Ms: 1.5, meanMs: 1, ci: { low: 1.4, high: 1.6 } } },
    benchErrors: [],
    ...over,
  };
}

export function evidence(over: Partial<Evidence> = {}): Evidence {
  return {
    schema: 1,
    runId: 'night-20261223-1700',
    decision: {
      id: 'validation',
      question: 'Which validator?',
      targetRepo: 'https://github.com/x/target',
      baseRef: 'main',
      seam: 'validation',
      criteria: [
        { metric: 'p95_latency_ms', weight: 60, direction: 'lower' },
        { metric: 'bundle_kb', weight: 40, direction: 'lower' },
      ],
      minScoreMargin: 8,
    },
    referee: { combinedSha: 'abcdef1234567890', visibleFiles: 2, holdoutFiles: 1 },
    contenders: [contender('zod'), contender('handrolled', { metrics: { p95_latency_ms: 1, heap_mb: 9, bundle_kb: 2 } })],
    scoring: {
      usedCriteria: [
        { metric: 'p95_latency_ms', weight: 60, direction: 'lower' },
        { metric: 'bundle_kb', weight: 40, direction: 'lower' },
      ],
      droppedCriteria: [],
    },
    verdict: {
      kind: 'WINNER',
      winner: 'handrolled',
      scores: [
        { id: 'handrolled', total: 100, perMetric: {} },
        { id: 'zod', total: 46.7, perMetric: {} },
      ],
      reasons: ['handrolled leads by 53.30 points'],
    },
    environment: { node: 'v24', os: 'win32 10', cpu: 'Test CPU', cpus: 8, totalMemGb: 16 },
    startedAt: '2026-12-23T17:00:00.000Z',
    finishedAt: '2026-12-23T18:00:00.000Z',
    ...over,
  };
}
