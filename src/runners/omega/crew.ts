import {
  AgentWorkflowRunner,
  OmegaRuntime,
  ProviderRegistry,
  ToolRegistry,
  defineWorkflow,
  inputStep,
  outputStep,
  tool,
  toolStep,
} from '@future-agi/omega-core';
import type { AgentWorkflowCheckpoint, AgentWorkflowStreamEvent } from '@future-agi/omega-core';
import { join } from 'node:path';
import type { Decision } from '../../core/schema/decision.js';
import { isTerminalContenderState } from '../../core/state/machine.js';
import { isQualifiedState, type DecisionPipeline, type RunLog } from '../../engine/pipeline.js';
import { readJson, writeJsonAtomic } from '../../engine/store/atomic.js';
import type { DecisionRecord } from '../../engine/store/run-store.js';

/**
 * The crew for one decision, as an Omega workflow with explicit handoffs:
 *   Referee -> Contender (one step per option; each hands its code change to Tirion) -> Judge -> Historian.
 * Omega checkpoints after every step (cookbook 39). Each tool is also idempotent on its own, so a
 * step that was running when the process died is re-run without repeating finished work inside it.
 */
export interface CrewContext {
  decision: Decision;
  rec: DecisionRecord;
  pipeline: DecisionPipeline;
  log: RunLog;
  stateDir: string;
  /** Writes the morning report and ADR; called by the Historian. */
  historian: () => Promise<string>;
  /** Wait before Omega retries a failed step (default 30 s). */
  retryBackoffMs?: number;
}

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };

/** The roles as Omega tools. Agents get tools, never shell access or file writes. */
export function crewTools(ctx: CrewContext): ReturnType<typeof tool>[] {
  const { decision, rec, pipeline } = ctx;
  // log a failed step before Omega retries it, so the run log says what went wrong
  const guard = <T>(role: string, fn: (input: unknown) => Promise<T>) => async (input: unknown): Promise<T> => {
    try {
      return await fn(input);
    } catch (err) {
      await ctx.log.event('omega', `decision=${decision.id} ${role} step failed: ${(err as Error).message.slice(0, 300)} (Omega retries it)`);
      throw err;
    }
  };
  return [
    tool({
      name: 'referee_freeze',
      description: 'Referee: freeze the interface, contract tests, holdout tests and benchmarks (hashes) before any contender starts.',
      inputSchema: { decision: 'string' },
      execute: guard('referee', async (): Promise<Json> => {
        await pipeline.referee(decision, rec);
        return { frozen: rec.referee?.frozen.combined ?? '', state: rec.state };
      }),
    }),
    tool({
      name: 'contender_build',
      description: 'Contender: hand this option to Tirion in its own worktree, then run tests, holdout tests and the SonarQube gate; retry within budget.',
      inputSchema: { decision: 'string', contender: 'string' },
      execute: guard('contender', async (input): Promise<Json> => {
        const id = String((input as { contender?: unknown }).contender);
        await pipeline.contender(decision, rec, id);
        const c = rec.contenders[id];
        return { contender: id, state: c?.state ?? 'unknown', attempts: c?.attempt ?? 0, reason: c?.disqualifiedReason ?? null };
      }),
    }),
    tool({
      name: 'judge_benchmark',
      description: 'Judge: verify frozen artifacts, then benchmark qualified contenders with interleaved, adaptive batches.',
      inputSchema: { decision: 'string' },
      execute: guard('judge', async (): Promise<Json> => {
        // safety net: a contender left mid-way by an earlier process is finished before judging
        for (const c of decision.contenders) {
          const state = rec.contenders[c.id]?.state;
          if (state && !isTerminalContenderState(state) && !isQualifiedState(state)) await pipeline.contender(decision, rec, c.id);
        }
        await pipeline.contendersDone(rec);
        await pipeline.benchmark(decision, rec);
        return { state: rec.state };
      }),
    }),
    tool({
      name: 'judge_verdict',
      description: 'Judge: score qualified contenders and decide WINNER, UNCONTESTED, TOO_CLOSE_TO_CALL, NO_QUALIFIED_OPTION or INCONCLUSIVE. Never forces a winner.',
      inputSchema: { decision: 'string' },
      execute: guard('judge', async (): Promise<Json> => {
        const e = await pipeline.judge(decision, rec);
        return { verdict: e.verdict.kind, winner: e.verdict.winner ?? null, reasons: e.verdict.reasons };
      }),
    }),
    tool({
      name: 'historian_write',
      description: 'Historian: write the ADR and the morning report from evidence.json only.',
      inputSchema: { decision: 'string' },
      execute: guard('historian', async (): Promise<Json> => ({ report: await ctx.historian() })),
    }),
  ];
}

const RETRY_BACKOFF_MS = 30_000;

export function crewWorkflow(decision: Decision, backoffMs = RETRY_BACKOFF_MS): ReturnType<typeof defineWorkflow>['workflow'] {
  const args = { decision: decision.id };
  const RETRY = { maxAttempts: 3, backoffMs };
  return defineWorkflow({
    id: `decision-${decision.id}`,
    name: `Spike Arena: ${decision.id}`,
    steps: [
      inputStep(),
      toolStep('referee', 'referee_freeze', { arguments: args, retry: RETRY, label: 'Referee' }),
      ...decision.contenders.map((c) =>
        toolStep(`contender_${c.id.replace(/-/g, '_')}`, 'contender_build', {
          arguments: { ...args, contender: c.id },
          retry: RETRY,
          label: `Contender ${c.id}`,
        }),
      ),
      toolStep('judge_benchmark', 'judge_benchmark', { arguments: args, retry: RETRY, label: 'Judge (benchmark)' }),
      toolStep('judge_verdict', 'judge_verdict', { arguments: args, retry: RETRY, label: 'Judge (verdict)' }),
      toolStep('historian', 'historian_write', { arguments: args, retry: RETRY, label: 'Historian' }),
      outputStep('final', { inputFrom: 'nodes.judge_verdict.content' }),
    ],
  }).workflow;
}

interface SavedCheckpoint {
  workflowRunId: string;
  /** Omega's own checkpoint, stored and handed back unchanged. */
  checkpoint: AgentWorkflowCheckpoint;
}

/** Runs (or resumes from its last Omega checkpoint) the crew for one decision. */
export async function runCrew(ctx: CrewContext): Promise<{ status: string; resumedAt?: number }> {
  const tools = new ToolRegistry();
  for (const t of crewTools(ctx)) tools.register(t);
  const runtime = new OmegaRuntime({ tools, providers: new ProviderRegistry() });
  const ckptPath = join(ctx.stateDir, `omega-${ctx.decision.id}.json`);
  const runner = new AgentWorkflowRunner({
    runtime,
    agents: [],
    onEvent: async (event: AgentWorkflowStreamEvent) => {
      const cp = event.checkpoint;
      if (event.kind !== 'workflow.checkpointed' || !cp) return;
      await writeJsonAtomic(ckptPath, { workflowRunId: event.workflowRunId ?? '', checkpoint: cp });
      await ctx.log.event('omega', `decision=${ctx.decision.id} checkpoint ${cp.phase} superstep=${cp.superstep} next=[${cp.nextNodeIds.join(',')}]`);
    },
  });
  const workflow = crewWorkflow(ctx.decision, ctx.retryBackoffMs);
  const saved = await readJson<SavedCheckpoint>(ckptPath);
  const input = { input: { decision: ctx.decision.id } };
  const finished = saved?.checkpoint.phase === 'finished';
  if (saved?.checkpoint.phase === 'failed') {
    // a failed run is started again; every tool skips the work it already finished
    await ctx.log.event('omega', `decision=${ctx.decision.id} previous workflow run failed; running it again (finished steps are skipped)`);
    const res = await runner.run(workflow, input);
    return { status: String(res.status) };
  }
  if (saved && !finished) {
    const res = await runner.resume(workflow, input, { checkpoint: saved.checkpoint });
    return { status: String(res.status), resumedAt: saved.checkpoint.superstep };
  }
  if (finished) return { status: 'completed' };
  const res = await runner.run(workflow, input);
  return { status: String(res.status) };
}
