import type { ArenaEvent } from '../events/index.js';

/** One option as the arena screen shows it. */
export interface ReplayContender {
  id: string;
  name: string;
  qualified: boolean;
  tested: boolean;
  reason: string;
  pullRequest: string;
  attempts: { seconds: number; failure: string }[];
  issues?: number;
  coverage?: number;
  metrics: Record<string, number>;
  /** Score per metric, 100 = best. */
  marks: Record<string, number>;
  /** p95 per benchmark scenario, in ms. */
  laps: Record<string, number>;
  code: string;
}

/** Everything the arena screen needs to play a run, finished or still going. */
export interface RunData {
  runId: string;
  decision: string;
  question: string;
  /** Set when the contest was about a folder on this computer. */
  project?: { path: string; target: string };
  /** Empty while the run is going. */
  finishedAt: string;
  criteria: { metric: string; weight: number }[];
  /** kind is PENDING until the judge has spoken. */
  verdict: { kind: string; pick?: string };
  contenders: ReplayContender[];
  events: ArenaEvent[];
}
