import { readFile, rm } from 'node:fs/promises';
import { cpus, platform, release, totalmem } from 'node:os';
import { join } from 'node:path';
import type { Bench } from '../adapters/bench/runner.js';
import type { CodingAgent } from '../adapters/coding-agent/types.js';
import type { Workspace } from '../adapters/git/worktrees.js';
import type { ExecFn } from '../adapters/process.js';
import { gateFeedback, type QualityGate } from '../adapters/quality-gate/types.js';
import { freezeArtifacts, verifyFrozen } from '../core/freeze/freeze.js';
import type { Evidence } from '../core/report/evidence.js';
import type { Decision } from '../core/schema/decision.js';
import { neverTested, type AttemptFacts } from '../core/scoring/outcome.js';
import { decide, type ContenderInput } from '../core/scoring/verdict.js';
import { transitionContender, transitionDecision, type ContenderEvent, type DecisionEvent } from '../core/state/machine.js';
import { BUILD_CHECKS, HOLDOUT_CHECK, holdoutFeedback, runCheck } from './checks.js';
import { toContenderEvidence } from './evidence.js';
import { ciWidthPct, computeMetrics, groupByScenario, metricValue, p95Interval, samplesOf, usableCriteria, type ContenderMetrics } from './metrics.js';
import { buildContenderPrompt, seamOf } from './prompt.js';
import { writeJsonAtomic } from './store/atomic.js';
import type { BuildEntry, CheckResult, ContenderRecord, DecisionRecord, RunStore } from './store/run-store.js';
import { blankImpl, installDependencies, usesPackages, writeBlankImpl } from './workspace.js';

export interface RunLog {
  event(component: string, message: string): Promise<void>;
}

export interface PipelineDeps {
  agent: CodingAgent;
  gate: QualityGate;
  git: Workspace;
  bench: Bench;
  exec: ExecFn;
  store: RunStore;
  log: RunLog;
  /** Where the target repo is cloned and contender worktrees live. */
  workdir: string;
  /** Where reports/<runId>/<decision>/ are written. */
  reportsDir: string;
  /** Environment for untrusted contender code (no secrets). */
  sandboxEnv: NodeJS.ProcessEnv;
  quick: boolean;
  now?: () => Date;
}

/** Benchmark sizes. Quick (Day Mode) keeps a decision to minutes. */
export function benchPlan(decision: Decision, quick: boolean): { batchRuns: number; minRuns: number; maxRuns: number; warmup: number } {
  if (quick) return { batchRuns: 20, minRuns: 40, maxRuns: 100, warmup: Math.min(5, decision.benchmark.warmup_runs) };
  return {
    batchRuns: 50,
    minRuns: decision.benchmark.min_runs,
    maxRuns: decision.benchmark.max_runs,
    warmup: decision.benchmark.warmup_runs,
  };
}

/** Steps of one decision: referee, one build per contender, benchmark, judge, historian. */
export function totalSteps(decision: Decision): number {
  return decision.contenders.length + 4;
}

const repoName = (url: string): string => url.replace(/\.git$/, '').split(/[/\\]/).filter(Boolean).at(-1) ?? 'target';

/** Contender states a (re)started step continues from. */
const RESUMABLE = new Set<ContenderRecord['state']>(['QUEUED', 'WORKTREE_READY', 'BUILDING', 'BUILT', 'CONTRACT_PASSED']);

export function isQualifiedState(state: ContenderRecord['state']): boolean {
  return state === 'GATE_PASSED' || state === 'BENCHMARKING' || state === 'DONE';
}

/** Runs one decision. Every public step is idempotent: finished work is detected and skipped. */
export class DecisionPipeline {
  private readonly now: () => Date;

  constructor(private readonly deps: PipelineDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  repoDir(decision: Decision): string {
    return join(this.deps.workdir, repoName(decision.target.repo));
  }

  /** Loads the decision record, creating it on first use. */
  async record(decision: Decision, file: string): Promise<DecisionRecord> {
    const existing = await this.deps.store.loadDecision(decision.id);
    if (existing) return existing;
    const contenders: Record<string, ContenderRecord> = {};
    for (const c of decision.contenders) {
      contenders[c.id] = {
        id: c.id,
        state: 'QUEUED',
        attempt: 0,
        branch: `arena/${this.deps.store.runId}/${decision.id}/${c.id}`,
        worktree: join(this.deps.workdir, 'wt', this.deps.store.runId, decision.id, c.id),
        builds: [],
        benchBatchesDone: {},
        benchErrors: [],
      };
    }
    const rec: DecisionRecord = { decisionId: decision.id, file, state: 'QUEUED', startedAt: this.now().toISOString(), contenders };
    await this.deps.store.saveDecision(rec);
    return rec;
  }

  private async advance(rec: DecisionRecord, event: DecisionEvent): Promise<void> {
    rec.state = transitionDecision(rec.state, event);
    await this.deps.store.saveDecision(rec);
  }

  private async move(rec: DecisionRecord, c: ContenderRecord, event: ContenderEvent, max: number): Promise<void> {
    c.state = transitionContender(c.state, event, { tirion_max_attempts: max });
    await this.deps.store.saveDecision(rec);
  }

  private step(decision: Decision, k: number): string {
    return `step=${k}/${totalSteps(decision)}`;
  }

  // ---------------------------------------------------------------- Referee

  /** Freezes the interface, contract tests, holdout tests and bench files before any contender starts. */
  async referee(decision: Decision, rec: DecisionRecord): Promise<void> {
    if (rec.state !== 'QUEUED') return this.skip('referee', decision, 1);
    const { git } = this.deps;
    const repo = this.repoDir(decision);
    await git.ensureClone(decision.target.repo, repo);
    const seam = seamOf(decision);
    const base = decision.target.base_ref;
    const contractDir = decision.target.contract_tests.split('/').slice(0, -1).join('/');
    const visible = [seam.interfaceFile, ...(await git.listFiles(repo, base, contractDir))];
    const holdout = (await git.listFiles(repo, base, 'holdout')).filter((f) => f.includes(seam.name));
    const bench = (await git.listFiles(repo, base, 'bench')).filter((f) => f.endsWith('run.ts') || f.includes(seam.name));
    const files = await Promise.all(
      [...new Set([...visible, ...holdout, ...bench])].map(async (path) => ({ path, content: normaliseEol(await git.showFile(repo, base, path)) })),
    );
    const frozen = freezeArtifacts(files);
    rec.referee = { frozen, visibleFiles: visible.length, holdoutFiles: holdout.length, seam: seam.name, implFile: seam.implFile };
    await this.advance(rec, { type: 'REFEREE_COMPLETE' });
    await this.deps.log.event(
      'referee',
      `decision=${decision.id} ${this.step(decision, 1)} frozen sha=${frozen.combined.slice(0, 12)} (${visible.length} visible, ${holdout.length} holdout, ${bench.length} bench files)`,
    );
  }

  private async skip(component: string, decision: Decision, k: number, who = ''): Promise<void> {
    await this.deps.log.event(component, `decision=${decision.id}${who} ${this.step(decision, k)} SKIP (already done)`);
  }

  // ---------------------------------------------------------------- Contender

  /** Hands the option to the coding agent, then checks it. Retries with feedback within the budget. */
  async contender(decision: Decision, rec: DecisionRecord, contenderId: string): Promise<void> {
    const c = rec.contenders[contenderId];
    if (!c) throw new Error(`unknown contender ${contenderId}`);
    const k = 2 + decision.contenders.findIndex((x) => x.id === contenderId);
    if (!RESUMABLE.has(c.state)) return this.skip('contender', decision, k, ` contender=${c.id}`);
    const max = decision.budgets.tirion_max_attempts;
    await this.prepareWorktree(decision, rec, c);
    const entry = c.builds.at(-1);
    if ((c.state === 'BUILT' || c.state === 'CONTRACT_PASSED') && entry) {
      // interrupted after Tirion finished: continue the checks of this attempt instead of rebuilding
      await this.deps.log.event('contender', `decision=${decision.id} contender=${c.id} attempt=${c.attempt} resuming checks from ${c.state}`);
      const event = c.state === 'BUILT' ? await this.afterBuild(decision, rec, c, entry, k) : await this.gateCheck(decision, rec, c, entry, k);
      await this.settle(decision, rec, c, entry, event);
    }
    while (readState(c) === 'WORKTREE_READY' || readState(c) === 'BUILDING') {
      if (c.state === 'WORKTREE_READY') {
        c.attempt += 1;
        await this.move(rec, c, { type: 'BUILD_START', attempt: c.attempt }, max);
      }
      await this.attempt(decision, rec, c, k);
    }
    // c.state was changed by the awaited calls above; re-read it without the narrowed type
    const finalState: ContenderRecord['state'] = readState(c);
    if (finalState === 'GATE_PASSED') c.bundleKb = await this.bundleKb(decision, c);
    await this.deps.store.saveDecision(rec);
  }

  private async prepareWorktree(decision: Decision, rec: DecisionRecord, c: ContenderRecord): Promise<void> {
    const { git } = this.deps;
    await git.createWorktree(this.repoDir(decision), decision.target.base_ref, c.branch, c.worktree);
    if (c.state === 'QUEUED') {
      await writeBlankImpl(c.worktree, seamOf(decision));
      await this.move(rec, c, { type: 'WORKTREE_READY' }, decision.budgets.tirion_max_attempts);
      return;
    }
    if (c.state === 'BUILDING' && (await git.isDirty(c.worktree))) {
      // crashed mid-build: throw away the half-written attempt in THIS worktree only, then redo it
      await git.resetWorktree(c.worktree, decision.target.base_ref);
      await writeBlankImpl(c.worktree, seamOf(decision));
      c.depsReady = false;
      await this.deps.store.saveDecision(rec);
      await this.deps.log.event('contender', `decision=${decision.id} contender=${c.id} attempt=${c.attempt} worktree reset after interrupted build`);
    }
  }

  private lastFailure(c: ContenderRecord): string | undefined {
    return c.builds.at(-1)?.failure;
  }

  /** Installs the option's packages once. A failure costs an attempt but no coding-agent time. */
  private async dependenciesReady(decision: Decision, rec: DecisionRecord, c: ContenderRecord): Promise<boolean> {
    if (c.depsReady) return true;
    const packages = decision.contenders.find((x) => x.id === c.id)?.packages ?? [];
    const res = await installDependencies(this.deps.exec, c.worktree, packages, this.deps.sandboxEnv);
    if (res.ok) {
      c.depsReady = true;
      await this.deps.store.saveDecision(rec);
      return true;
    }
    const entry: BuildEntry = { attempt: c.attempt, exitCode: 1, timedOut: false, durationMs: 0, model: 'none', outcome: 'not started', checks: { dependencies: res } };
    c.builds.push(entry);
    const event = this.fail(`decision=${decision.id} contender=${c.id}`, entry, 'BUILD_FAILED', c.attempt, `dependency install failed:\n${res.output}`);
    await this.settle(decision, rec, c, entry, event);
    return false;
  }

  private async attempt(decision: Decision, rec: DecisionRecord, c: ContenderRecord, k: number): Promise<void> {
    if (!(await this.dependenciesReady(decision, rec, c))) return;
    const max = decision.budgets.tirion_max_attempts;
    const prompt = buildContenderPrompt(decision, c.id, this.lastFailure(c));
    await rm(join(c.worktree, 'holdout'), { recursive: true, force: true }); // hidden from the contender
    await this.deps.log.event('tirion', `decision=${decision.id} contender=${c.id} ${this.step(decision, k)} attempt=${c.attempt}/${max} BUILD_START`);
    const build = await this.deps.agent.build({
      worktree: c.worktree,
      prompt,
      timeoutSec: decision.budgets.build_timeout_min * 60,
      logDir: join(this.deps.store.dir, 'tirion', decision.id, c.id),
      attempt: c.attempt,
    });
    const mins = Math.floor(build.durationMs / 60000);
    const secs = Math.round((build.durationMs % 60000) / 1000);
    await this.deps.log.event(
      'tirion',
      `decision=${decision.id} contender=${c.id} ${this.step(decision, k)} attempt=${c.attempt}/${max} exit=${build.exitCode} duration=${mins}m${secs}s model=${build.model}${build.costUsd === undefined ? '' : ` cost=$${build.costUsd.toFixed(4)}`}`,
    );
    const entry: BuildEntry = {
      attempt: c.attempt,
      exitCode: build.exitCode,
      timedOut: build.timedOut,
      durationMs: build.durationMs,
      model: build.model,
      outcome: build.outcome,
      checks: {},
    };
    if (build.error) entry.agentError = build.error;
    if (build.costUsd !== undefined) entry.costUsd = build.costUsd;
    if (build.inputTokens !== undefined) entry.inputTokens = build.inputTokens;
    if (build.outputTokens !== undefined) entry.outputTokens = build.outputTokens;
    c.builds.push(entry);
    await this.deps.store.saveDecision(rec);
    const event = await this.verify(decision, rec, c, entry, k);
    await this.settle(decision, rec, c, entry, event);
  }

  /** Applies the outcome of an attempt: next state, and the disqualification reason when the budget is spent. */
  private async settle(decision: Decision, rec: DecisionRecord, c: ContenderRecord, entry: BuildEntry, event: ContenderEvent): Promise<void> {
    await this.move(rec, c, event, decision.budgets.tirion_max_attempts);
    if ('error' in event && readState(c) === 'DISQUALIFIED') {
      c.untested = neverTested(c.builds.map(toFacts));
      const what = c.untested ? 'no finished implementation' : `failed ${event.type.replace('_FAILED', '').toLowerCase()}`;
      c.disqualifiedReason = `${what} after ${c.attempt} attempt(s): ${reasonFor(entry)}`;
      await this.deps.store.saveDecision(rec);
      await this.deps.log.event('contender', `decision=${decision.id} contender=${c.id} ${c.untested ? 'NOT_TESTED' : 'DISQUALIFIED'} ${c.disqualifiedReason}`);
    }
  }

  /** Runs the checks in order; returns the state-machine event for the first failure, or the final success. */
  private async verify(decision: Decision, rec: DecisionRecord, c: ContenderRecord, entry: BuildEntry, k: number): Promise<ContenderEvent> {
    const who = `decision=${decision.id} contender=${c.id}`;
    const max = decision.budgets.tirion_max_attempts;
    const env = this.deps.sandboxEnv;
    if (await this.implUnchanged(decision, c)) {
      entry.checks.changed = { ok: false, output: 'implementation file unchanged' };
      return this.fail(who, entry, 'BUILD_FAILED', c.attempt, this.noChangeFeedback(decision, c));
    }
    const packages = decision.contenders.find((x) => x.id === c.id)?.packages ?? [];
    if (!usesPackages(await this.readImpl(decision, c), packages)) {
      // otherwise the result would be published under the name of a library the code never touches
      entry.checks.changed = { ok: false, output: 'option packages not imported' };
      return this.fail(who, entry, 'BUILD_FAILED', c.attempt, `Wrong option: ${seamOf(decision).implFile} imports none of ${packages.join(', ')}. Implement it with that library.`);
    }
    for (const spec of BUILD_CHECKS.slice(0, 2)) {
      const res = await this.check(who, entry, spec.name, () => runCheck(this.deps.exec, c.worktree, spec, env));
      if (!res.ok) return this.fail(who, entry, 'BUILD_FAILED', c.attempt, `${spec.name} failed:\n${res.output}`);
    }
    await this.move(rec, c, { type: 'BUILD_SUCCESS' }, max);
    return this.afterBuild(decision, rec, c, entry, k);
  }

  /** Contract tests, hidden holdout tests and the tamper check, then the SonarQube gate. */
  private async afterBuild(decision: Decision, rec: DecisionRecord, c: ContenderRecord, entry: BuildEntry, k: number): Promise<ContenderEvent> {
    const who = `decision=${decision.id} contender=${c.id}`;
    const max = decision.budgets.tirion_max_attempts;
    const env = this.deps.sandboxEnv;
    const contractSpec = BUILD_CHECKS[2];
    if (contractSpec) {
      const contract = await this.check(who, entry, 'contract', () => runCheck(this.deps.exec, c.worktree, contractSpec, env));
      if (!contract.ok) return this.fail(who, entry, 'CONTRACT_FAILED', c.attempt, `contract tests failed:\n${contract.output}`);
    }
    await this.deps.git.restorePaths(c.worktree, decision.target.base_ref, ['holdout']);
    const holdout = await this.check(who, entry, 'holdout', () => runCheck(this.deps.exec, c.worktree, HOLDOUT_CHECK, env));
    if (!holdout.ok) return this.fail(who, entry, 'CONTRACT_FAILED', c.attempt, holdoutFeedback(holdout));
    const tamper = await this.check(who, entry, 'tamper', () => this.tamperCheck(rec, c));
    if (!tamper.ok) return this.fail(who, entry, 'CONTRACT_FAILED', c.attempt, tamper.output);
    await this.move(rec, c, { type: 'CONTRACT_PASSED' }, max);
    return this.gateCheck(decision, rec, c, entry, k);
  }

  private async check(who: string, entry: BuildEntry, name: string, run: () => Promise<CheckResult>): Promise<CheckResult> {
    const res = await run();
    entry.checks[name] = res;
    await this.deps.log.event('check', `${who} attempt=${entry.attempt} name=${name} ok=${res.ok}`);
    return res;
  }

  private fail(who: string, entry: BuildEntry, type: 'BUILD_FAILED' | 'CONTRACT_FAILED' | 'GATE_FAILED', attempt: number, failure: string): ContenderEvent {
    entry.failure = failure;
    void this.deps.log.event('contender', `${who} attempt=${attempt} ${type} ${reasonFor(entry)}`.slice(0, 400));
    return { type, attempt, error: firstLine(failure) };
  }

  /** The contender may only change its implementation and dependencies. Referee files must hash the same. */
  private async tamperCheck(rec: DecisionRecord, c: ContenderRecord): Promise<CheckResult> {
    const frozen = rec.referee?.frozen;
    if (!frozen) return { ok: false, output: 'no frozen referee artifacts' };
    const files = await Promise.all(
      frozen.files.map(async (f) => ({ path: f.path, content: normaliseEol(await readFile(join(c.worktree, f.path), 'utf8').catch(() => '')) })),
    );
    const res = verifyFrozen(frozen, files);
    return res.ok
      ? { ok: true, output: 'referee artifacts unchanged' }
      : { ok: false, output: `You changed files you must not touch: ${res.changed.join(', ')}. Restore them; only change the implementation file and dependencies.` };
  }

  /** Neither the placeholder nor a copy of the target's own implementation counts as an implementation. */
  private async implUnchanged(decision: Decision, c: ContenderRecord): Promise<boolean> {
    const implFile = seamOf(decision).implFile;
    const base = normaliseEol(await this.deps.git.showFile(this.repoDir(decision), decision.target.base_ref, implFile));
    const now = await this.readImpl(decision, c);
    return now === base || now === blankImpl(seamOf(decision));
  }

  private async readImpl(decision: Decision, c: ContenderRecord): Promise<string> {
    return normaliseEol(await readFile(join(c.worktree, seamOf(decision).implFile), 'utf8').catch(() => ''));
  }

  private noChangeFeedback(decision: Decision, c: ContenderRecord): string {
    const contender = decision.contenders.find((x) => x.id === c.id);
    return `No implementation: ${seamOf(decision).implFile} is still the empty placeholder or a copy of the original file. Write your option in it (${contender?.brief ?? c.id}).`;
  }

  /** Push, PR and gate. Any failure here fails this attempt (and can be retried); it never stops the decision. */
  private async gateCheck(decision: Decision, rec: DecisionRecord, c: ContenderRecord, entry: BuildEntry, k: number): Promise<ContenderEvent> {
    const who = `decision=${decision.id} contender=${c.id}`;
    if (await this.implUnchanged(decision, c)) return this.fail(who, entry, 'GATE_FAILED', c.attempt, this.noChangeFeedback(decision, c));
    try {
      return await this.pushAndGate(decision, rec, c, entry, k, who);
    } catch (err) {
      entry.checks.publish = { ok: false, output: (err as Error).message.slice(0, 500) };
      return this.fail(who, entry, 'GATE_FAILED', c.attempt, `pull request or SonarQube step failed: ${(err as Error).message.slice(0, 500)}`);
    }
  }

  private async pushAndGate(decision: Decision, rec: DecisionRecord, c: ContenderRecord, entry: BuildEntry, k: number, who: string): Promise<ContenderEvent> {
    const { git } = this.deps;
    c.commitSha = await git.commitAll(c.worktree, `arena: ${decision.id}/${c.id} attempt ${c.attempt}`);
    await git.push(c.worktree, c.branch);
    c.pr ??= await git.openPullRequest(c.worktree, {
      branch: c.branch,
      base: decision.target.base_ref,
      title: `[arena] ${decision.id}: ${c.id}`,
      body: `Spike Arena contender for "${decision.question}".\n\nBuilt by Tirion. Proposed for review only; Spike Arena never merges automatically.`,
    });
    await this.deps.store.saveDecision(rec);
    const gate = await this.deps.gate.check({ pullRequest: c.pr, commitSha: c.commitSha, measureFile: seamOf(decision).implFile });
    c.gate = gate;
    entry.checks.gate = { ok: gate.passed, output: gate.rawRef };
    await this.deps.log.event(
      'sonar',
      `decision=${decision.id} contender=${c.id} ${this.step(decision, k)} pr=#${c.pr} gate=${gate.status} issues=${gate.issues.length}`,
    );
    if (!gate.passed) return this.fail(who, entry, 'GATE_FAILED', c.attempt, gateFeedback(gate));
    return { type: 'GATE_PASSED' };
  }

  /** Minified ESM bundle size of the seam (interface + implementation + dependencies), in KB. */
  private async bundleKb(decision: Decision, c: ContenderRecord): Promise<number | undefined> {
    const res = await this.deps.exec(
      'npx',
      ['esbuild', decision.target.interface, '--bundle', '--minify', '--platform=node', '--format=esm', '--log-level=error'],
      { cwd: c.worktree, timeoutMs: 120_000, env: this.deps.sandboxEnv },
    );
    return res.code === 0 ? Math.round((Buffer.byteLength(res.stdout, 'utf8') / 1024) * 100) / 100 : undefined;
  }

  /** Marks the contender phase finished once every contender is qualified or disqualified. */
  async contendersDone(rec: DecisionRecord): Promise<void> {
    if (rec.state === 'REFEREE_READY') await this.advance(rec, { type: 'ALL_CONTENDERS_DONE' });
  }

  // ---------------------------------------------------------------- Judge: benchmark

  /**
   * Interleaved, adaptive benchmark. Samples on disk are the source of truth, so after a crash the
   * next batch continues where the last saved one ended; finished batches never run again.
   */
  async benchmark(decision: Decision, rec: DecisionRecord): Promise<void> {
    const k = decision.contenders.length + 2;
    const qualified = Object.values(rec.contenders).filter((c) => isQualifiedState(c.state));
    if (rec.state !== 'CONTENDERS_DONE' || qualified.every((c) => c.state === 'DONE')) {
      return this.skip('judge', decision, k, ' benchmark');
    }
    await this.assertFrozen(rec, qualified);
    const max = decision.budgets.tirion_max_attempts;
    for (const c of qualified) if (c.state === 'GATE_PASSED') await this.move(rec, c, { type: 'BENCHMARK_START', batch: 0 }, max);
    for (const scenario of decision.benchmark.scenarios) await this.benchScenario(decision, rec, qualified, scenario, k);
    for (const c of qualified) if (c.state === 'BENCHMARKING') await this.move(rec, c, { type: 'BENCHMARK_COMPLETE' }, max);
  }

  private async assertFrozen(rec: DecisionRecord, contenders: ContenderRecord[]): Promise<void> {
    for (const c of contenders) {
      const res = await this.tamperCheck(rec, c);
      if (!res.ok) throw new Error(`judge refuses to benchmark ${c.id}: ${res.output}`);
    }
  }

  private async batchesOn(decision: Decision, c: ContenderRecord, scenario: string): Promise<number> {
    const all = await this.deps.store.readSamples(decision.id, c.id);
    return all.filter((b) => b.scenario === scenario).length;
  }

  private async benchScenario(decision: Decision, rec: DecisionRecord, cs: ContenderRecord[], scenario: string, k: number): Promise<void> {
    const plan = benchPlan(decision, this.deps.quick);
    const maxBatches = Math.ceil(plan.maxRuns / plan.batchRuns);
    for (let batch = 0; batch < maxBatches; batch++) {
      // rotate the order each batch (A,B,C then B,C,A ...) so machine drift does not favour one contender
      const order = cs.map((_, i) => cs[(i + batch) % cs.length]).filter((x): x is ContenderRecord => x !== undefined);
      for (const c of order) await this.runBatchOnce(decision, rec, c, scenario, batch, plan);
      const runs = (batch + 1) * plan.batchRuns;
      if (runs >= plan.minRuns && (await this.tightEnough(decision, cs, scenario))) break;
    }
    await this.deps.log.event('judge', `decision=${decision.id} ${this.step(decision, k)} scenario=${scenario} benchmarked ${cs.length} contender(s)`);
  }

  private async runBatchOnce(
    decision: Decision,
    rec: DecisionRecord,
    c: ContenderRecord,
    scenario: string,
    batch: number,
    plan: ReturnType<typeof benchPlan>,
  ): Promise<void> {
    if ((await this.batchesOn(decision, c, scenario)) > batch) return; // done before a restart
    try {
      const res = await this.deps.bench.runBatch({
        worktree: c.worktree,
        seam: seamOf(decision).name,
        scenario,
        runs: plan.batchRuns,
        warmup: plan.warmup,
        seed: batch + 1,
      });
      await this.deps.store.appendSamples(decision.id, c.id, { scenario, batch, ...res });
      c.benchBatchesDone[scenario] = batch + 1;
      await this.deps.log.event('bench', `decision=${decision.id} contender=${c.id} scenario=${scenario} batch=${batch + 1} runs=${res.samplesMs.length}`);
    } catch (err) {
      c.benchErrors.push(`${scenario} batch ${batch + 1}: ${(err as Error).message}`);
      await this.deps.log.event('bench', `decision=${decision.id} contender=${c.id} scenario=${scenario} batch=${batch + 1} FAILED ${(err as Error).message}`);
    }
    await this.deps.store.saveDecision(rec);
  }

  private async tightEnough(decision: Decision, cs: ContenderRecord[], scenario: string): Promise<boolean> {
    for (const c of cs) {
      const batches = (await this.deps.store.readSamples(decision.id, c.id)).filter((b) => b.scenario === scenario);
      const samples = samplesOf(batches);
      if (samples.length === 0) return false;
      const { point, ci } = p95Interval(samples, 1);
      if (ciWidthPct(point, ci) > decision.benchmark.target_ci_width_pct) return false;
    }
    return true;
  }

  // ---------------------------------------------------------------- Judge: verdict

  /** Computes metrics and the verdict, and writes evidence.json. */
  async judge(decision: Decision, rec: DecisionRecord): Promise<Evidence> {
    const k = decision.contenders.length + 3;
    const dir = join(this.deps.reportsDir, this.deps.store.runId, decision.id);
    const metrics = new Map<string, ContenderMetrics>();
    for (const c of Object.values(rec.contenders)) {
      const batches = await this.deps.store.readSamples(decision.id, c.id);
      const input: Parameters<typeof computeMetrics>[0] = { batches };
      if (c.bundleKb !== undefined) input.bundleKb = c.bundleKb;
      if (c.gate?.cognitiveComplexity !== undefined) input.cognitiveComplexity = c.gate.cognitiveComplexity;
      if (c.gate) input.sonarIssues = c.gate.issues.length;
      metrics.set(c.id, computeMetrics(input));
    }
    const qualified = Object.values(rec.contenders).filter((c) => isScorable(c, metrics.get(c.id)));
    const qMetrics = qualified.map((c) => metrics.get(c.id)).filter((m): m is ContenderMetrics => m !== undefined);
    const { criteria, dropped } = usableCriteria(decision.criteria, qMetrics);
    const inputs: ContenderInput[] = Object.values(rec.contenders).map((c) => toVerdictInput(c, metrics.get(c.id), criteria));
    const verdict = decide({ criteria, contenders: inputs, minScoreMargin: decision.decision_rule.min_score_margin });
    rec.verdict = verdict;
    rec.reportDir = dir;
    if (rec.state === 'CONTENDERS_DONE') await this.advance(rec, { type: 'JUDGE_COMPLETE' });
    const evidence = this.evidence(decision, rec, metrics, criteria, dropped);
    await writeJsonAtomic(join(dir, 'evidence.json'), evidence);
    await this.deps.log.event(
      'judge',
      `decision=${decision.id} ${this.step(decision, k)} verdict=${verdict.kind}${verdict.winner ? ` winner=${verdict.winner}` : ''}${verdict.candidate ? ` candidate=${verdict.candidate}` : ''} (${verdict.reasons.join('; ')})`,
    );
    return evidence;
  }

  private evidence(
    decision: Decision,
    rec: DecisionRecord,
    metrics: Map<string, ContenderMetrics>,
    used: Decision['criteria'],
    dropped: Decision['criteria'],
  ): Evidence {
    const cpu = cpus();
    return {
      schema: 1,
      runId: this.deps.store.runId,
      decision: {
        id: decision.id,
        question: decision.question,
        targetRepo: decision.target.repo,
        baseRef: decision.target.base_ref,
        seam: seamOf(decision).name,
        criteria: decision.criteria,
        minScoreMargin: decision.decision_rule.min_score_margin,
      },
      referee: {
        combinedSha: rec.referee?.frozen.combined ?? '',
        visibleFiles: rec.referee?.visibleFiles ?? 0,
        holdoutFiles: rec.referee?.holdoutFiles ?? 0,
      },
      contenders: decision.contenders.map((d) => {
        const c = rec.contenders[d.id];
        if (!c) throw new Error(`missing record for ${d.id}`);
        return toContenderEvidence(d.brief, c, metrics.get(d.id));
      }),
      scoring: {
        usedCriteria: used,
        droppedCriteria: dropped.map((c) => ({ metric: c.metric, weight: c.weight, reason: 'not measured for every qualified contender' })),
      },
      verdict: rec.verdict ?? { kind: 'NO_QUALIFIED_OPTION', scores: [], reasons: [] },
      environment: {
        node: process.version,
        os: `${platform()} ${release()}`,
        cpu: cpu[0]?.model.trim() ?? 'unknown',
        cpus: cpu.length,
        totalMemGb: Math.round((totalmem() / 1024 ** 3) * 10) / 10,
      },
      startedAt: rec.startedAt,
      finishedAt: this.now().toISOString(),
    };
  }
}

/** Reads a contender's state as its full union type (TypeScript keeps narrowing across awaits). */
function readState(c: ContenderRecord): ContenderRecord['state'] {
  return c.state;
}

/** Git on Windows checks files out with CRLF; hashes compare content, not line endings. */
export function normaliseEol(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

/** The lines of a failure worth showing in one line: test totals, type errors, gate conditions. */
function summarise(failure: string | undefined): string {
  const lines = (failure ?? '').split('\n').filter((l) => /Tests\s+\d|error TS|npm error|condition |failed|changed files/i.test(l));
  return lines.slice(0, 3).map((l) => l.trim()).join('; ').slice(0, 300) || firstLine(failure);
}

/** One line for logs and reports. An agent that stopped early is the real cause, so it comes first. */
function reasonFor(entry: BuildEntry): string {
  const what = summarise(entry.failure);
  return entry.agentError ? `coding agent stopped: ${entry.agentError}; ${what}` : what;
}

function toFacts(b: BuildEntry): AttemptFacts {
  const checks = Object.fromEntries(Object.entries(b.checks).map(([name, res]) => [name, res.ok]));
  return { exitCode: b.exitCode, timedOut: b.timedOut, checks, ...(b.failure ? { failure: b.failure } : {}) };
}

function firstLine(text: string | undefined): string {
  return (text ?? '').split('\n').find((l) => l.trim())?.trim().slice(0, 200) ?? '';
}

/** Qualified and actually benchmarked (a contender whose every benchmark batch failed cannot be scored). */
export function isScorable(c: ContenderRecord, m: ContenderMetrics | undefined): m is ContenderMetrics {
  return c.state === 'DONE' && m !== undefined && Object.keys(m.perScenario).length > 0;
}

function toVerdictInput(c: ContenderRecord, m: ContenderMetrics | undefined, criteria: Decision['criteria']): ContenderInput {
  if (!isScorable(c, m)) {
    const reason = c.state === 'DONE' ? `benchmark produced no samples (${c.benchErrors.length} batch errors)` : `ended in state ${c.state}`;
    return { id: c.id, qualified: false, disqualifiedReason: c.disqualifiedReason ?? reason, untested: c.untested ?? false };
  }
  const values: Record<string, number> = {};
  for (const cr of criteria) values[cr.metric] = metricValue(m, cr.metric) ?? 0;
  return { id: c.id, qualified: true, metrics: values, ci: m.ci };
}
