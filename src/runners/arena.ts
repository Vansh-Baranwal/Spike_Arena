import { existsSync, readFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { BenchRunner } from '../adapters/bench/runner.js';
import { TirionAgent, type ModelRoute } from '../adapters/coding-agent/tirion.js';
import { GitWorktrees } from '../adapters/git/worktrees.js';
import { activeChildPids, killTree, realExec, realFetch, sleep, type ExecFn, type FetchFn } from '../adapters/process.js';
import { LocalSonarRules } from '../adapters/quality-gate/sonar-rules.js';
import { SonarCloudGate } from '../adapters/quality-gate/sonarqube-cloud.js';
import { createRunLog, toLocalIso } from '../core/log/run-log.js';
import { parseDecision, type Decision } from '../core/schema/decision.js';
import { isTerminalContenderState } from '../core/state/machine.js';
import { scrubbedEnv } from '../engine/checks.js';
import { DecisionPipeline, totalSteps, type RunLog } from '../engine/pipeline.js';
import { writeReports } from '../engine/reports.js';
import { readJson, writeJsonAtomic } from '../engine/store/atomic.js';
import { acquireLock, pidIsAlive } from '../engine/store/lock.js';
import { latestUnfinishedRun, RunStore, type DecisionRecord, type RunRecord } from '../engine/store/run-store.js';
import { runCrew } from './omega/crew.js';

/** Loads KEY=VALUE lines from a .env file into process.env without overriding existing variables. */
export function loadEnvFile(path: string, env: NodeJS.ProcessEnv = process.env): void {
  if (!existsSync(path)) return;
  for (const raw of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    const eq = line.indexOf('=');
    if (line.startsWith('#') || eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_]\w*$/.test(key)) continue;
    env[key] ??= unquote(line.slice(eq + 1).trim());
  }
}

function unquote(value: string): string {
  const first = value.at(0);
  return value.length >= 2 && (first === '"' || first === "'") && value.at(-1) === first ? value.slice(1, -1) : value;
}

export interface ArenaConfig {
  root: string;
  stateRoot: string;
  reportsDir: string;
  runsDir: string;
  workdir: string;
  tirionBin: string;
  routes: ModelRoute[];
  sonar: { token: string; organization: string; projectKey: string };
  targetRepoUrl?: string;
  webhookUrl?: string;
}

/** "nvidia:nvidia/nemotron-3-ultra-550b-a55b,google:gemini-3.1-flash-lite" -> routes */
export function parseRoutes(spec: string | undefined): ModelRoute[] {
  if (!spec) return [];
  return spec
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const i = s.indexOf(':');
      if (i <= 0) throw new Error(`TIRION_ROUTES entry "${s}" must look like profile:model`);
      return { profile: s.slice(0, i), model: s.slice(i + 1) };
    });
}

export function configFromEnv(root: string, env: NodeJS.ProcessEnv = process.env): ArenaConfig {
  const cfg: ArenaConfig = {
    root,
    stateRoot: resolve(root, env.ARENA_STATE_DIR ?? '.arena/state'),
    reportsDir: resolve(root, 'reports'),
    runsDir: resolve(root, 'runs'),
    workdir: resolve(root, env.ARENA_WORKDIR ?? '.arena/work'),
    tirionBin: env.TIRION_BIN ?? 'tirion',
    routes: parseRoutes(env.TIRION_ROUTES),
    sonar: {
      token: env.SONAR_TOKEN ?? '',
      organization: env.SONAR_ORGANIZATION ?? '',
      projectKey: env.SONAR_PROJECT_KEY_TARGET ?? '',
    },
  };
  if (env.TARGET_REPO_URL) cfg.targetRepoUrl = env.TARGET_REPO_URL;
  if (env.REPORT_WEBHOOK_URL) cfg.webhookUrl = env.REPORT_WEBHOOK_URL;
  return cfg;
}

/** Runs on someone's own project are called local-...: git ignores their logs and reports, which quote private code. */
export function newRunId(mode: RunRecord['mode'] | 'local', now = new Date()): string {
  const iso = toLocalIso(now);
  return `${mode}-${iso.slice(0, 10).replace(/-/g, '')}-${iso.slice(11, 16).replace(':', '')}`;
}

export async function decisionFilesIn(dir: string): Promise<string[]> {
  return (await readdir(dir)).filter((f) => f.endsWith('.spike.yaml')).sort((a, b) => a.localeCompare(b)).map((f) => join(dir, f));
}

export async function loadDecision(file: string, env: NodeJS.ProcessEnv = process.env): Promise<Decision> {
  return parseDecision(await readFile(file, 'utf8'), env);
}

async function hasProject(files: readonly string[]): Promise<boolean> {
  const decisions = await Promise.all(files.map((f) => loadDecision(f).catch(() => undefined)));
  return decisions.some((d) => d?.target.project !== undefined);
}

/** Where a run stands, for the RESUMED line: first unfinished decision and contender. */
export function resumePoint(decision: Decision, rec: DecisionRecord | undefined): { contender: string; step: number } {
  if (!rec || rec.state === 'QUEUED') return { contender: '-', step: 1 };
  const idx = decision.contenders.findIndex((c) => !isTerminalContenderState(rec.contenders[c.id]?.state ?? 'QUEUED') && rec.contenders[c.id]?.state !== 'GATE_PASSED');
  if (rec.state === 'REFEREE_READY' && idx >= 0) return { contender: decision.contenders[idx]?.id ?? '-', step: 2 + idx };
  if (rec.state === 'REFEREE_READY' || rec.state === 'CONTENDERS_DONE') return { contender: '-', step: decision.contenders.length + 2 };
  if (rec.state === 'JUDGED') return { contender: '-', step: decision.contenders.length + 4 };
  return { contender: '-', step: totalSteps(decision) };
}

export interface RunOptions {
  mode: RunRecord['mode'];
  decisionFiles: string[];
  quick: boolean;
  maxHours?: number;
  /** Resume this run id instead of the latest unfinished one. */
  runId?: string;
  /** Only resume (any mode); fail if there is nothing to resume. */
  resumeOnly?: boolean;
  exec?: ExecFn;
  fetch?: FetchFn;
}

/** Kills children (e.g. a Tirion build) left running by a crashed arena process. */
async function cleanupOrphans(stateDir: string, log: RunLog): Promise<void> {
  const saved = (await readJson<{ pids: number[] }>(join(stateDir, 'children.json')))?.pids ?? [];
  for (const pid of saved.filter(pidIsAlive)) {
    killTree(pid);
    await log.event('arena', `killed orphaned child pid=${pid} from the previous process`);
  }
}

/** Day Mode and Night Mode share this loop: a durable queue of decisions, each run by its Omega crew. */
export async function runQueue(cfg: ArenaConfig, opts: RunOptions): Promise<{ runId: string; report?: string }> {
  const existing = opts.runId
    ? await new RunStore(cfg.stateRoot, opts.runId).loadRun()
    : await latestUnfinishedRun(
        cfg.stateRoot,
        opts.resumeOnly ? undefined : opts.mode,
        // `arena run X` must never continue a leftover run of another decision
        opts.mode === 'day' && !opts.resumeOnly ? opts.decisionFiles.map((f) => resolve(f)) : undefined,
      );
  // a run marked DONE can still be continued by id when some of its decisions never finished
  const resuming = existing !== undefined && (existing.status !== 'DONE' || (await unfinishedDecisions(existing, new RunStore(cfg.stateRoot, existing.runId))).length > 0);
  if (opts.resumeOnly && !resuming) throw new Error('nothing to resume: no unfinished run found');
  const run: RunRecord = resuming
    ? existing
    : {
        runId: newRunId((await hasProject(opts.decisionFiles)) ? 'local' : opts.mode),
        mode: opts.mode,
        createdAt: new Date().toISOString(),
        decisionFiles: opts.decisionFiles.map((f) => resolve(f)),
        status: 'RUNNING',
        restarts: 0,
        options: { quick: opts.quick },
      };
  const store = new RunStore(cfg.stateRoot, run.runId);
  const log = await createRunLog({ dir: cfg.runsDir, runId: run.runId });
  const lock = await acquireLock(store.dir);
  await writeJsonAtomic(join(cfg.stateRoot, 'current-run.json'), { runId: run.runId, mode: run.mode, pid: process.pid });
  if (lock.tookOverFrom !== undefined) await log.event('arena', `LOCK_TAKEOVER stale lock of pid=${lock.tookOverFrom} (process no longer running)`);
  await cleanupOrphans(store.dir, log);
  const heartbeat = setInterval(() => {
    void lock.heartbeat();
    void writeJsonAtomic(join(store.dir, 'children.json'), { pids: activeChildPids() });
  }, 15_000);
  try {
    if (resuming) {
      run.restarts += 1;
      if (run.status !== 'RUNNING') run.windowStartedAt = new Date().toISOString();
      run.status = 'RUNNING';
      await store.saveRun(run);
      await logResume(run, store, log);
    } else {
      await store.saveRun(run);
      await log.event('arena', `RUN_START run=${run.runId} mode=${run.mode} decisions=${run.decisionFiles.length}${run.options.quick ? ' quick' : ''}`);
    }
    const finished = await processQueue(cfg, run, store, log, opts);
    run.status = finished ? 'DONE' : 'PAUSED';
    await store.saveRun(run);
    const report = await historian(cfg, run, store, log);
    await log.event('arena', `${finished ? 'RUN_DONE' : 'RUN_PAUSED'} run=${run.runId} report=${report}`);
    return { runId: run.runId, report };
  } finally {
    clearInterval(heartbeat);
    await lock.release();
  }
}

async function logResume(run: RunRecord, store: RunStore, log: RunLog): Promise<void> {
  for (const file of run.decisionFiles) {
    const decision = await loadDecision(file);
    const rec = await store.loadDecision(decision.id);
    if (rec?.state === 'REPORTED') continue;
    const p = resumePoint(decision, rec);
    await log.event('arena', `RESUMED run=${run.runId} decision=${decision.id} contender=${p.contender} step=${p.step}/${totalSteps(decision)} restart=${run.restarts}`);
    return;
  }
  await log.event('arena', `RESUMED run=${run.runId} all decisions finished; writing the report`);
}

function deps(cfg: ArenaConfig, store: RunStore, log: RunLog, quick: boolean, exec: ExecFn, fetchFn: FetchFn): DecisionPipeline {
  const agent = new TirionAgent({ bin: cfg.tirionBin, exec, routes: cfg.routes, env: process.env });
  const gate = new SonarCloudGate({ ...cfg.sonar, fetch: fetchFn, sleep, pollMs: 20_000, timeoutMs: 1_200_000 });
  const sandbox = scrubbedEnv(process.env);
  return new DecisionPipeline({
    agent,
    gate,
    rules: new LocalSonarRules(),
    git: new GitWorktrees(exec),
    bench: new BenchRunner(exec, 300_000, sandbox),
    exec,
    store,
    log,
    workdir: cfg.workdir,
    reportsDir: cfg.reportsDir,
    sandboxEnv: sandbox,
    quick,
  });
}

/** Works through the queue. Returns false when --max-hours stopped it with decisions still queued. */
async function processQueue(cfg: ArenaConfig, run: RunRecord, store: RunStore, log: RunLog, opts: RunOptions): Promise<boolean> {
  const started = Date.parse(run.windowStartedAt ?? run.createdAt);
  const pipeline = deps(cfg, store, log, run.options.quick, opts.exec ?? realExec, opts.fetch ?? realFetch);
  for (const file of run.decisionFiles) {
    const decision = await loadDecision(file);
    if ((await store.loadDecision(decision.id))?.state === 'REPORTED') continue;
    if (opts.maxHours !== undefined && Date.now() - started > opts.maxHours * 3_600_000) {
      await log.event('arena', `STOPPED max-hours=${opts.maxHours} reached; remaining decisions stay queued`);
      return false;
    }
    const rec = await pipeline.record(decision, file);
    await log.event('arena', `DECISION_START decision=${decision.id} contenders=${decision.contenders.length} steps=${totalSteps(decision)}`);
    const historianForDecision = async (): Promise<string> => {
      const report = await historian(cfg, run, store, log);
      if (rec.state === 'JUDGED') rec.state = 'ADR_WRITTEN';
      if (rec.state === 'ADR_WRITTEN') rec.state = 'REPORTED';
      rec.finishedAt = new Date().toISOString();
      await store.saveDecision(rec);
      return report;
    };
    try {
      const res = await runCrew({ decision, rec, pipeline, log, stateDir: store.dir, historian: historianForDecision });
      await log.event('arena', `DECISION_DONE decision=${decision.id} omega=${res.status}${res.resumedAt === undefined ? '' : ` resumed-from-superstep=${res.resumedAt}`}`);
    } catch (err) {
      await log.event('arena', `DECISION_ERROR decision=${decision.id} ${(err as Error).message.slice(0, 300)}`);
    }
  }
  return true;
}

/** Decisions of a run that have no verdict yet. */
async function unfinishedDecisions(run: RunRecord, store: RunStore): Promise<string[]> {
  const unfinished: string[] = [];
  for (const file of run.decisionFiles) {
    const d = await loadDecision(file).catch(() => undefined);
    const rec = d ? await store.loadDecision(d.id) : undefined;
    if (!rec || (rec.state !== 'REPORTED' && rec.state !== 'JUDGED' && rec.state !== 'ADR_WRITTEN')) unfinished.push(d?.id ?? basename(file));
  }
  return unfinished;
}

async function historian(cfg: ArenaConfig, run: RunRecord, store: RunStore, log: RunLog): Promise<string> {
  const unfinished = await unfinishedDecisions(run, store);
  const req: Parameters<typeof writeReports>[0] = {
    reportsDir: cfg.reportsDir,
    runId: run.runId,
    logPath: join(cfg.runsDir, `${run.runId}.log`),
    startedAt: run.createdAt,
    finishedAt: new Date().toISOString(),
    unfinished,
  };
  if (cfg.targetRepoUrl) req.targetRepoUrl = cfg.targetRepoUrl;
  if (cfg.webhookUrl) {
    req.webhookUrl = cfg.webhookUrl;
    req.post = async (url, body) => {
      await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    };
  }
  const out = await writeReports(req);
  await log.event('historian', `report written ${out.md} (${out.adrs.length} ADR file(s))`);
  return out.md;
}

/** `arena report <runId>`: regenerate the report and ADRs from saved evidence. */
export async function regenerateReport(cfg: ArenaConfig, runId: string): Promise<string> {
  const store = new RunStore(cfg.stateRoot, runId);
  const run = await store.loadRun();
  if (!run) throw new Error(`no run ${runId} under ${cfg.stateRoot}`);
  const log = await createRunLog({ dir: cfg.runsDir, runId });
  return historian(cfg, run, store, log);
}
