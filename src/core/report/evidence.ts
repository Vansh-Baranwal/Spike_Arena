import type { VerdictResult } from '../scoring/verdict.js';

/** Everything the morning report and the ADR may say. The Historian may not use any other source. */
export interface Evidence {
  schema: 1;
  runId: string;
  decision: {
    id: string;
    question: string;
    targetRepo: string;
    /** Set for a contest on someone's own project. */
    project?: { path: string; target: string; tests: boolean };
    baseRef: string;
    seam: string;
    criteria: Array<{ metric: string; weight: number; direction: 'lower' | 'higher' }>;
    minScoreMargin: number;
  };
  referee: { combinedSha: string; visibleFiles: number; holdoutFiles: number };
  contenders: ContenderEvidence[];
  scoring: {
    usedCriteria: Array<{ metric: string; weight: number; direction: 'lower' | 'higher' }>;
    droppedCriteria: Array<{ metric: string; weight: number; reason: string }>;
  };
  verdict: VerdictResult;
  environment: { node: string; os: string; cpu: string; cpus: number; totalMemGb: number };
  startedAt: string;
  finishedAt: string;
}

export interface AttemptEvidence {
  attempt: number;
  model: string;
  exitCode: number;
  timedOut: boolean;
  durationSec: number;
  costUsd?: number;
  inputTokens?: number;
  outputTokens?: number;
  failure?: string;
  checks: Record<string, boolean>;
}

export interface ContenderEvidence {
  id: string;
  brief: string;
  qualified: boolean;
  disqualifiedReason?: string;
  /** Did not qualify because no finished implementation was ever judged. */
  untested?: boolean;
  branch: string;
  pullRequest?: string;
  commitSha?: string;
  attempts: AttemptEvidence[];
  gate?: { status: string; issues: number; conditions: Array<{ metric: string; status: string; actual?: string }>; link: string };
  metrics: Record<string, number>;
  ci: Record<string, { low: number; high: number }>;
  perScenario: Record<string, { runs: number; p95Ms: number; meanMs: number; ci: { low: number; high: number } }>;
  benchErrors: string[];
}
