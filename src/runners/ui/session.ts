import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { killTree, realExec } from '../../adapters/process.js';
import type { RunData } from '../../core/report/replay.js';
import { decisionEvents, liveReplay, loadFinished } from '../../engine/replay.js';
import type { Course, CourseStep } from '../../engine/scout/course.js';
import { decisionId, decisionYaml, parsePlan, scoutPlan, type Plan } from '../../engine/scout/plan.js';
import type { Survey } from '../../engine/project/survey.js';
import { applyChanges, changesOf, saveTo, type Applied, type Change } from '../../engine/project/apply.js';
import type { Decision } from '../../core/schema/decision.js';
import type { CodingAgent } from '../../adapters/coding-agent/types.js';
import { readJson } from '../../engine/store/atomic.js';
import { pidIsAlive, type LockInfo } from '../../engine/store/lock.js';
import { RunStore, type ContenderRecord } from '../../engine/store/run-store.js';
import { decisionFilesIn, loadDecision, type ArenaConfig } from '../arena.js';

export interface DecisionCard {
  id: string;
  /** Name of the person's own project, when it is about one. */
  project?: string;
  question: string;
  options: string[];
  file: string;
}

export interface RunCard {
  run: string;
  decision: string;
  question: string;
  finishedAt: string;
}

/** What the screen shows right now. */
export type Session =
  | { stage: 'idle'; error?: string }
  | { stage: 'scouting' }
  | { stage: 'course'; step: CourseStep; attempt: number; plan: Plan }
  | { stage: 'running'; run?: RunData; canStop: boolean }
  | { stage: 'done'; run: RunData };

/** The parts that reach outside this process, so tests can replace them. */
export interface Outside {
  agent: CodingAgent;
  /** Reads the part of a project that the idea is about. */
  look(path: string, target: string): Promise<Survey>;
  buildCourse(id: string, plan: Plan, onStep: (step: CourseStep, attempt: number) => void): Promise<Course>;
  taken(): Promise<string[]>;
  pin(plan: Plan): Promise<Record<string, string>>;
  save(id: string, yaml: string): Promise<string>;
  launch(file: string, quick: boolean): ChildProcess;
}

export class BusyError extends Error {
  constructor() {
    super('The arena is busy. One decision at a time.');
    this.name = 'BusyError';
  }
}

/** Starts the normal command line in its own process, so a run behaves exactly as `arena run` does. */
export function launchCli(root: string, file: string, quick: boolean): ChildProcess {
  const args = [...process.execArgv, process.argv[1] ?? '', 'run', file, ...(quick ? ['--quick'] : [])];
  return spawn(process.execPath, args, { cwd: root, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err)).slice(0, 400);

/** One decision at a time, from question to verdict. */
export class ArenaSession {
  private now: Session = { stage: 'idle' };
  private child?: ChildProcess;
  private readonly listeners = new Set<(s: Session) => void>();

  constructor(
    private readonly cfg: ArenaConfig,
    private readonly outside: Outside,
  ) {}

  get state(): Session {
    return this.now;
  }

  onChange(listener: (s: Session) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(next: Session): void {
    this.now = next;
    for (const listener of this.listeners) listener(next);
  }

  private assertFree(): void {
    if (this.now.stage !== 'idle' && this.now.stage !== 'done') throw new BusyError();
  }

  async decisions(): Promise<DecisionCard[]> {
    const dirs = [join(this.cfg.root, 'decisions'), join(this.cfg.root, 'decisions', 'scouted')];
    const files = (await Promise.all(dirs.map((d) => decisionFilesIn(d).catch(() => [])))).flat();
    const cards = await Promise.all(
      files.map(async (file) => {
        const d = await loadDecision(file).catch(() => undefined);
        return d ? [{ id: d.id, ...(d.target.project ? { project: basename(d.target.project.path) } : {}), question: d.question, options: d.contenders.map((c) => c.id.replace(/-(lib|handrolled)$/, '')), file: basename(file) }] : [];
      }),
    );
    return cards.flat();
  }

  private async fileOf(id: string): Promise<string> {
    const card = (await this.decisions()).find((d) => d.id === id);
    if (!card) throw new Error(`There is no decision called "${id}".`);
    const top = join(this.cfg.root, 'decisions');
    return (await readdir(top)).includes(card.file) ? join(top, card.file) : join(top, 'scouted', card.file);
  }

  async runs(): Promise<RunCard[]> {
    const names = (await readdir(this.cfg.reportsDir, { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory()).map((d) => d.name);
    const cards = await Promise.all(
      names.map(async (run) => {
        const ids = (await readdir(join(this.cfg.reportsDir, run), { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
        const found = await Promise.all(ids.map((id) => loadFinished(this.cfg, run, id).catch(() => undefined)));
        // a run in which nothing ran has nothing to show
        return found.flatMap((r) => (r && r.contenders.some((c) => c.qualified) ? [{ run, decision: r.decision, question: r.question, finishedAt: r.finishedAt }] : []));
      }),
    );
    return cards.flat().sort((a, b) => b.finishedAt.localeCompare(a.finishedAt));
  }

  async replay(run: string, decision: string): Promise<RunData | undefined> {
    const known = (await this.runs()).some((r) => r.run === run && r.decision === decision);
    return known ? loadFinished(this.cfg, run, decision) : undefined;
  }

  /** Free text in, editable plan out. Nothing is built yet. */
  async scout(input: string, project?: { path: string; target: string }): Promise<Plan> {
    this.assertFree();
    this.set({ stage: 'scouting' });
    const dir = await mkdtemp(join(tmpdir(), 'arena-scout-'));
    try {
      const survey = project ? await this.outside.look(project.path, project.target) : undefined;
      const plan = await scoutPlan(this.outside.agent, { input, dir, ...(survey ? { survey } : {}) });
      this.set({ stage: 'idle' });
      return plan;
    } catch (err) {
      this.set({ stage: 'idle' });
      throw err;
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
      await rm(`${dir}-log`, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** Starts an approved plan. Returns once the plan is accepted; the rest is reported through onChange. */
  startPlan(raw: unknown, quick: boolean): void {
    const plan = parsePlan(raw);
    this.assertFree();
    this.set({ stage: 'course', step: 'writing', attempt: 1, plan });
    void this.prepare(plan, quick).catch((err: unknown) => this.set({ stage: 'idle', error: messageOf(err) }));
  }

  private async prepare(plan: Plan, quick: boolean): Promise<void> {
    const pinned = await this.outside.pin(plan);
    const id = decisionId(plan.question, [...(await this.outside.taken()), ...(await this.decisions()).map((d) => d.id)]);
    const course = await this.outside.buildCourse(id, plan, (step, attempt) => this.set({ stage: 'course', step, attempt, plan }));
    const file = await this.outside.save(id, decisionYaml(plan, id, course, pinned));
    this.launch(file, quick);
  }

  async startDecision(id: string, quick: boolean): Promise<void> {
    this.assertFree();
    const file = await this.fileOf(id);
    this.assertFree();
    this.launch(file, quick);
  }

  private launch(file: string, quick: boolean): void {
    const child = this.outside.launch(file, quick);
    this.child = child;
    this.runId = '';
    this.lastSeen = '';
    let stderr = '';
    child.stderr?.setEncoding('utf8').on('data', (d: string) => (stderr = (stderr + d).slice(-2000)));
    this.set({ stage: 'running', canStop: true });
    child.on('error', (err) => (stderr = err.message));
    child.on('close', (code) => {
      delete this.child;
      if (this.now.stage !== 'running') return;
      const why = stderr.trim().split('\n').at(-1) ?? '';
      if (code !== 0) this.set({ stage: 'idle', error: why || `The run stopped (exit ${code ?? 'unknown'}).` });
      else void this.refresh();
    });
  }

  /** Stops the run this screen started. Starting the same decision again continues where it stopped. */
  stop(): void {
    const pid = this.child?.pid;
    if (pid === undefined) throw new Error('This run was not started from here.');
    this.set({ stage: 'idle' });
    killTree(pid);
  }

  /** The newest run, when its process is alive: ours, or one started on the command line. */
  private async current(): Promise<string | undefined> {
    const run = await readJson<{ runId: string; pid: number }>(join(this.cfg.stateRoot, 'current-run.json')).catch(() => undefined);
    if (!run) return undefined;
    // the run's own lock tells a live run from an old one whose process number was given to something else
    const lock = await readJson<LockInfo>(join(this.cfg.stateRoot, run.runId, 'arena.lock')).catch(() => undefined);
    if (lock?.pid !== run.pid || !pidIsAlive(run.pid) || Date.now() - Date.parse(lock.heartbeatAt) > 120_000) return undefined;
    return this.child && run.pid !== this.child.pid ? undefined : run.runId;
  }

  private lastSeen = '';
  private runId = '';

  /** Called every second: reads the run's files and reports what is new. */
  async refresh(): Promise<void> {
    const busyHere = this.now.stage === 'scouting' || this.now.stage === 'course';
    if (busyHere) return;
    const runId = await this.current();
    if (runId) this.runId = runId;
    else if (this.now.stage !== 'running' || !this.runId || this.child) return;
    const run = await this.read(this.runId);
    if (!run) return;
    const seen = `${run.runId} ${run.decision} ${run.events.length} ${run.finishedAt} ${runId ?? ''}`;
    if (seen === this.lastSeen) return;
    // a finished run found on disk at start-up is history, not news
    if (run.finishedAt && this.now.stage !== 'running') return;
    this.lastSeen = seen;
    if (run.finishedAt && !runId) this.set({ stage: 'done', run });
    else if (!runId) this.set({ stage: 'idle', error: 'The run stopped before the verdict. Start it again to continue.' });
    else this.set({ stage: 'running', run, canStop: this.child !== undefined });
  }

  private async option(run: string, decisionId: string, id: string): Promise<{ decision: Decision; record: ContenderRecord; path: string }> {
    // only names that a list from this server contains get anywhere near a path
    if (!(await this.runs()).some((r) => r.run === run && r.decision === decisionId)) throw new Error('That run was not found.');
    const rec = await new RunStore(this.cfg.stateRoot, run).loadDecision(decisionId);
    const record = rec?.contenders[id];
    const decision = rec ? await loadDecision(rec.file) : undefined;
    const path = decision?.target.project?.path;
    if (!record || !decision || !path) throw new Error('This option was not built in a project on this computer.');
    if (record.state !== 'DONE') throw new Error('This option did not pass every check.');
    return { decision, record, path };
  }

  async changes(run: string, decision: string, option: string): Promise<Change[]> {
    const o = await this.option(run, decision, option);
    return changesOf(realExec, o.decision, o.record);
  }

  /** Puts an option's changes into the project it was made for. */
  async apply(run: string, decision: string, option: string): Promise<Applied> {
    this.assertFree();
    const o = await this.option(run, decision, option);
    const backup = join(this.cfg.stateRoot, run, 'backup', `${decision}-${option}-${Date.now()}`);
    return applyChanges(o.path, await changesOf(realExec, o.decision, o.record), backup);
  }

  async save(run: string, decision: string, option: string, folder: string): Promise<void> {
    await saveTo(realExec, (await this.option(run, decision, option)).record, folder);
  }

  private async read(runId: string): Promise<RunData | undefined> {
    const store = new RunStore(this.cfg.stateRoot, runId);
    const record = await store.loadRun();
    if (!record) return undefined;
    // the decision being worked on is the last one that has a record
    let shown: { file: string; id: string } | undefined;
    for (const file of record.decisionFiles) {
      const d = await loadDecision(file).catch(() => undefined);
      if (d && (await store.loadDecision(d.id))) shown = { file, id: d.id };
    }
    if (!shown) return undefined;
    const events = await decisionEvents(this.cfg.runsDir, runId, shown.id);
    if (events.some((e) => e.type === 'verdict')) {
      const done = await loadFinished(this.cfg, runId, shown.id);
      if (done) return done;
    }
    return liveReplay(await loadDecision(shown.file), await store.loadDecision(shown.id), store, events);
  }
}

export async function courseIds(workdir: string): Promise<string[]> {
  await mkdir(join(workdir, 'course'), { recursive: true });
  return readdir(join(workdir, 'course'));
}
