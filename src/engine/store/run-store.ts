import { appendFile, mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FrozenArtifacts } from '../../core/freeze/freeze.js';
import type { VerdictResult } from '../../core/scoring/verdict.js';
import type { ContenderState, DecisionState } from '../../core/state/machine.js';
import type { GateResult } from '../../adapters/quality-gate/types.js';
import type { RulesReport } from '../../adapters/quality-gate/sonar-rules.js';
import { readJson, writeJsonAtomic } from './atomic.js';

export interface RunRecord {
  runId: string;
  mode: 'day' | 'night';
  createdAt: string;
  decisionFiles: string[];
  /** PAUSED: stopped by --max-hours with decisions still queued. */
  status: 'RUNNING' | 'PAUSED' | 'DONE';
  /** When the current --max-hours budget started; a paused run gets a new one when it continues. */
  windowStartedAt?: string;
  /** How many times this run was started again after a stop. */
  restarts: number;
  options: { quick: boolean };
}

export interface CheckResult {
  ok: boolean;
  /** Trimmed output, kept as evidence and fed back to the next attempt. */
  output: string;
}

export interface BuildEntry {
  attempt: number;
  exitCode: number;
  timedOut: boolean;
  durationMs: number;
  model: string;
  outcome: string;
  /** Why the coding agent itself stopped early, when it says so. */
  agentError?: string;
  costUsd?: number;
  inputTokens?: number;
  outputTokens?: number;
  checks: Record<string, CheckResult>;
  /** Why the attempt did not qualify (empty when it did). */
  failure?: string;
}

export interface ContenderRecord {
  id: string;
  state: ContenderState;
  attempt: number;
  branch: string;
  worktree: string;
  pr?: string;
  commitSha?: string;
  builds: BuildEntry[];
  gate?: GateResult;
  bundleKb?: number;
  disqualifiedReason?: string;
  /** Out of the race without a finished implementation ever being judged. */
  untested?: boolean;
  /** What Sonar's rules say about the code before this option changed it. */
  rulesBefore?: RulesReport;
  /** The option's packages are installed in the worktree. */
  depsReady?: boolean;
  benchBatchesDone: Record<string, number>;
  benchErrors: string[];
}

export interface DecisionRecord {
  decisionId: string;
  file: string;
  state: DecisionState;
  startedAt: string;
  finishedAt?: string;
  referee?: { frozen: FrozenArtifacts; visibleFiles: number; holdoutFiles: number; seam: string; implFile: string };
  contenders: Record<string, ContenderRecord>;
  verdict?: VerdictResult;
  reportDir?: string;
}

export interface SampleBatch {
  scenario: string;
  batch: number;
  samplesMs: number[];
  heapUsedMb: number;
  opsPerRun: number;
}

/** Checkpoint storage for one run under <root>/<runId>/. Every write is atomic. */
export class RunStore {
  readonly dir: string;

  constructor(
    readonly root: string,
    readonly runId: string,
  ) {
    this.dir = join(root, runId);
  }

  loadRun(): Promise<RunRecord | undefined> {
    return readJson<RunRecord>(join(this.dir, 'run.json'));
  }

  saveRun(run: RunRecord): Promise<void> {
    return writeJsonAtomic(join(this.dir, 'run.json'), run);
  }

  loadDecision(id: string): Promise<DecisionRecord | undefined> {
    return readJson<DecisionRecord>(join(this.dir, `${id}.json`));
  }

  saveDecision(rec: DecisionRecord): Promise<void> {
    return writeJsonAtomic(join(this.dir, `${rec.decisionId}.json`), rec);
  }

  private samplesPath(decision: string, contender: string): string {
    return join(this.dir, `samples-${decision}-${contender}.ndjson`);
  }

  async readSamples(decision: string, contender: string): Promise<SampleBatch[]> {
    let text: string;
    try {
      text = await readFile(this.samplesPath(decision, contender), 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
    const out: SampleBatch[] = [];
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try {
        out.push(JSON.parse(line) as SampleBatch);
      } catch {
        // a torn last line from a crash mid-append: that batch is simply re-run
      }
    }
    return out;
  }

  /** Appends a batch once. Returns false when that scenario+batch is already on disk. */
  async appendSamples(decision: string, contender: string, batch: SampleBatch): Promise<boolean> {
    const existing = await this.readSamples(decision, contender);
    if (existing.some((b) => b.scenario === batch.scenario && b.batch === batch.batch)) return false;
    await mkdir(this.dir, { recursive: true });
    await appendFile(this.samplesPath(decision, contender), `${JSON.stringify(batch)}\n`, 'utf8');
    return true;
  }
}

const sameFiles = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((f, i) => f === b[i]);

/** The newest run under `root` whose status is not DONE, optionally of one mode and one exact list of decision files. */
export async function latestUnfinishedRun(root: string, mode?: RunRecord['mode'], files?: readonly string[]): Promise<RunRecord | undefined> {
  let names: string[];
  try {
    names = await readdir(root);
  } catch {
    return undefined;
  }
  const runs: RunRecord[] = [];
  for (const name of names) {
    const run = await readJson<RunRecord>(join(root, name, 'run.json'));
    if (run && run.status !== 'DONE' && (mode === undefined || run.mode === mode) && (files === undefined || sameFiles(run.decisionFiles, files))) runs.push(run);
  }
  runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return runs[0];
}
