import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { eventsFromLog, type ArenaEvent } from '../core/events/index.js';
import type { ContenderEvidence, Evidence } from '../core/report/evidence.js';
import type { ReplayContender, RunData } from '../core/report/replay.js';
import type { Decision } from '../core/schema/decision.js';
import { percentile } from '../core/scoring/stats.js';
import { toContenderEvidence } from './evidence.js';
import { groupByScenario, samplesOf } from './metrics.js';
import { isQualifiedState } from './pipeline.js';
import { readJson } from './store/atomic.js';
import type { ContenderRecord, DecisionRecord, RunStore } from './store/run-store.js';

const text = (file: string): Promise<string> => readFile(file, 'utf8').catch(() => '');

/** "date-fns-lib" -> "date-fns": the suffix only tells our own example options apart. */
const shortName = (id: string): string => id.replace(/-(lib|handrolled)$/, '');

const firstLine = (failure = ''): string => (failure.split('\n')[0] ?? '').slice(0, 160);

function coverageOf(c: ContenderEvidence): number | undefined {
  const value = Number(c.gate?.conditions.find((x) => x.metric === 'new_coverage')?.actual);
  return Number.isFinite(value) ? value : undefined;
}

function contenderOf(c: ContenderEvidence, repo: string, extra: Pick<ReplayContender, 'marks' | 'laps' | 'code'>): ReplayContender {
  const coverage = coverageOf(c);
  return {
    id: c.id,
    name: shortName(c.id),
    qualified: c.qualified,
    tested: !c.untested,
    reason: c.disqualifiedReason ?? '',
    pullRequest: c.pullRequest ? `${repo}/pull/${c.pullRequest}` : '',
    attempts: c.attempts.map((a) => ({ seconds: a.durationSec, failure: firstLine(a.failure) })),
    ...(c.gate ? { issues: c.gate.issues } : {}),
    ...(coverage === undefined ? {} : { coverage }),
    metrics: c.metrics,
    ...extra,
  };
}

/** Older logs have no "check" lines; their results are in the evidence, in the order the engine runs them. */
export function withChecks(events: ArenaEvent[], evidence: Evidence): ArenaEvent[] {
  if (events.some((e) => e.type === 'check')) return events;
  return events.flatMap<ArenaEvent>((e) => {
    if (e.type !== 'build_ended') return [e];
    const checks = evidence.contenders.find((c) => c.id === e.contender)?.attempts.find((a) => a.attempt === e.attempt)?.checks ?? {};
    const names = ['install', 'typecheck', 'contract', 'holdout', 'tamper'].filter((n) => n in checks);
    return [e, ...names.map((name) => ({ at: e.at, decision: e.decision, type: 'check' as const, contender: e.contender, attempt: e.attempt, name, ok: checks[name] === true }))];
  });
}

/** The screen needs to know when each workload starts, not every batch of it. */
export function shownEvents(events: ArenaEvent[]): ArenaEvent[] {
  const started = new Set<string>();
  return events.filter((e) => e.type !== 'bench' || (!started.has(e.scenario) && started.add(e.scenario)));
}

const webUrl = (repo: string): string => repo.replace(/\.git$/, '');

/** A finished decision, from its evidence file. */
export function finishedReplay(evidence: Evidence, events: ArenaEvent[], code: Record<string, string> = {}): RunData {
  const pick = evidence.verdict.winner ?? evidence.verdict.candidate;
  return {
    runId: evidence.runId,
    decision: evidence.decision.id,
    question: evidence.decision.question,
    ...(evidence.decision.project ? { project: evidence.decision.project } : {}),
    finishedAt: evidence.finishedAt,
    criteria: evidence.scoring.usedCriteria.map(({ metric, weight }) => ({ metric, weight })),
    verdict: { kind: evidence.verdict.kind, ...(pick ? { pick } : {}) },
    contenders: evidence.contenders.map((c) =>
      contenderOf(c, webUrl(evidence.decision.targetRepo), {
        marks: evidence.verdict.scores.find((s) => s.id === c.id)?.perMetric ?? {},
        laps: Object.fromEntries(Object.entries(c.perScenario).map(([s, r]) => [s, r.p95Ms])),
        code: code[c.id] ?? '',
      }),
    ),
    events: shownEvents(withChecks(events, evidence)),
  };
}

const emptyRecord = (id: string): ContenderRecord => ({ id, state: 'QUEUED', attempt: 0, branch: '', worktree: '', builds: [], benchBatchesDone: {}, benchErrors: [] });

/** A decision that is still going, from its checkpoints. */
export async function liveReplay(decision: Decision, rec: DecisionRecord | undefined, store: RunStore, events: ArenaEvent[]): Promise<RunData> {
  const raced = events.some((e) => e.type === 'race_ended');
  const contenders = await Promise.all(
    decision.contenders.map(async ({ id, brief }) => {
      const c = rec?.contenders[id] ?? emptyRecord(id);
      const batches = raced ? await store.readSamples(decision.id, id) : [];
      const laps = Object.fromEntries([...groupByScenario(batches)].map(([s, b]) => [s, percentile(samplesOf(b), 95)]));
      const shown = contenderOf(toContenderEvidence(brief, c, undefined), webUrl(decision.target.repo), { marks: {}, laps, code: '' });
      return { ...shown, qualified: isQualifiedState(c.state) };
    }),
  );
  return {
    runId: store.runId,
    decision: decision.id,
    question: decision.question,
    ...(decision.target.project ? { project: { path: decision.target.project.path, target: decision.target.project.target } } : {}),
    finishedAt: '',
    criteria: decision.criteria.map(({ metric, weight }) => ({ metric, weight })),
    verdict: { kind: 'PENDING' },
    contenders,
    events: shownEvents(events),
  };
}

export interface ReplayPaths {
  reportsDir: string;
  runsDir: string;
  workdir: string;
}

/** The code an option was judged on, when its worktree is still on this computer. */
export async function codeOf(paths: ReplayPaths, evidence: Evidence): Promise<Record<string, string>> {
  const { id, seam, project } = evidence.decision;
  const entries = evidence.contenders.map(async (c) => {
    if (project) return [c.id, await text(join(paths.reportsDir, evidence.runId, id, `${c.id}.patch`))] as const;
    const file = join(paths.workdir, 'wt', evidence.runId, id, c.id, 'src', seam, 'impl.ts');
    return [c.id, (await text(file)).replace(/\r\n/g, '\n')] as const;
  });
  return Object.fromEntries(await Promise.all(entries));
}

export async function decisionEvents(runsDir: string, runId: string, decisionId: string): Promise<ArenaEvent[]> {
  return eventsFromLog(await text(join(runsDir, `${runId}.log`))).filter((e) => e.decision === decisionId);
}

/** The replay of a finished decision, or undefined when it has no evidence. */
export async function loadFinished(paths: ReplayPaths, runId: string, decisionId: string): Promise<RunData | undefined> {
  const evidence = await readJson<Evidence>(join(paths.reportsDir, runId, decisionId, 'evidence.json'));
  if (!evidence) return undefined;
  return finishedReplay(evidence, await decisionEvents(paths.runsDir, runId, decisionId), await codeOf(paths, evidence));
}

