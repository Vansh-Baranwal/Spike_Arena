import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { FakeBench } from '../../src/adapters/bench/runner.js';
import { FakeCodingAgent } from '../../src/adapters/coding-agent/fake.js';
import type { PullRequestSpec, Workspace } from '../../src/adapters/git/worktrees.js';
import { FakeQualityGate } from '../../src/adapters/quality-gate/fake.js';
import type { Decision } from '../../src/core/schema/decision.js';
import { DecisionPipeline, type RunLog } from '../../src/engine/pipeline.js';
import { RunStore } from '../../src/engine/store/run-store.js';
import { fakeExec } from './fakes.js';

export const BASE: Record<string, string> = {
  'src/validation/index.ts': 'export * from "./impl.js";\n',
  'src/validation/impl.ts': 'export const v = 1;\n',
  'tests/validation/contract.test.ts': 'test\n',
  'holdout/validation.holdout.test.ts': 'hidden\n',
  'bench/run.ts': 'bench\n',
  'bench/validation.ts': 'scenarios\n',
};

/** In-memory "remote" plus real worktree folders on disk. */
export class FakeWorkspace implements Workspace {
  readonly pushes: string[] = [];
  readonly prs: PullRequestSpec[] = [];
  resets = 0;
  private sha = 0;

  async ensureClone(): Promise<void> {}
  async fetch(): Promise<void> {}
  async createWorktree(_repo: string, _base: string, _branch: string, path: string): Promise<void> {
    if (existsSync(path)) return;
    for (const [f, c] of Object.entries(BASE)) await this.write(path, f, c);
  }
  async isDirty(path: string): Promise<boolean> {
    return (await readFile(join(path, 'src/validation/impl.ts'), 'utf8')) !== BASE['src/validation/impl.ts'];
  }
  async resetWorktree(path: string): Promise<void> {
    this.resets++;
    for (const [f, c] of Object.entries(BASE)) await this.write(path, f, c);
  }
  async restorePaths(path: string, _ref: string, paths: readonly string[]): Promise<void> {
    for (const [f, c] of Object.entries(BASE)) if (paths.some((p) => f.startsWith(p))) await this.write(path, f, c);
  }
  async showFile(_repo: string, _ref: string, file: string): Promise<string> {
    return BASE[file] ?? '';
  }
  async listFiles(_repo: string, _ref: string, dir: string): Promise<string[]> {
    return Object.keys(BASE).filter((f) => f.startsWith(`${dir}/`));
  }
  async listWorking(): Promise<string[]> {
    return [];
  }
  async changedFiles(): Promise<string[]> {
    return [];
  }
  async undoFiles(): Promise<void> {}
  async patch(): Promise<string> {
    return '';
  }
  async commitAll(): Promise<string> {
    return `sha${++this.sha}`;
  }
  async headSha(): Promise<string> {
    return `sha${this.sha}`;
  }
  async push(_path: string, branch: string): Promise<void> {
    this.pushes.push(branch);
  }
  async openPullRequest(_path: string, spec: PullRequestSpec): Promise<string> {
    this.prs.push(spec);
    return String(this.prs.length);
  }
  async write(root: string, file: string, content: string): Promise<void> {
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), content);
  }
  async remove(root: string, file: string): Promise<void> {
    await rm(join(root, file), { force: true });
  }
}

export function decision(over: Partial<Decision> = {}): Decision {
  return {
    id: 'validation',
    question: 'Which validator?',
    target: { repo: 'https://github.com/x/target.git', base_ref: 'main', interface: 'src/validation/index.ts', contract_tests: 'tests/validation/contract.test.ts' },
    contenders: [
      { id: 'fast', brief: 'Fast one.' },
      { id: 'slow', brief: 'Slow one.' },
    ],
    benchmark: { scenarios: ['s1', 's2'], warmup_runs: 2, min_runs: 40, max_runs: 60, target_ci_width_pct: 1000, interleave: true },
    criteria: [
      { metric: 'p95_latency_ms', weight: 70, direction: 'lower' },
      { metric: 'bundle_kb', weight: 30, direction: 'lower' },
    ],
    budgets: { tirion_max_attempts: 2, tirion_max_turns: 10, build_timeout_min: 5 },
    decision_rule: { min_score_margin: 5 },
    ...over,
  };
}

export class MemoryLog implements RunLog {
  readonly lines: string[] = [];
  async event(component: string, message: string): Promise<void> {
    this.lines.push(`${component} ${message}`);
  }
}

export interface Harness {
  pipeline: DecisionPipeline;
  agent: FakeCodingAgent;
  gate: FakeQualityGate;
  bench: FakeBench;
  git: FakeWorkspace;
  store: RunStore;
  log: MemoryLog;
  exec: ReturnType<typeof fakeExec>;
  root: string;
}

export interface HarnessOptions {
  agentScript?: ConstructorParameters<typeof FakeCodingAgent>[0];
  gateScript?: ConstructorParameters<typeof FakeQualityGate>[0];
  execFail?: (cmd: string, args: readonly string[]) => boolean;
  crashOnBench?: number;
  root?: string;
}

/** A pipeline wired to fakes. Agents "write code" by changing impl.ts in the worktree. */
export async function harness(opts: HarnessOptions = {}): Promise<Harness> {
  const root = opts.root ?? (await mkdtemp(join(tmpdir(), 'arena-pipe-')));
  const git = new FakeWorkspace();
  const agent = new FakeCodingAgent(
    opts.agentScript ??
      (async (task) => {
        await git.write(task.worktree, 'src/validation/impl.ts', `export const v = ${task.attempt + 1};\n`);
        return {};
      }),
  );
  const gate = new FakeQualityGate(opts.gateScript);
  let benchCalls = 0;
  const bench = new FakeBench((req) => {
    benchCalls++;
    if (opts.crashOnBench !== undefined && benchCalls === opts.crashOnBench) throw new Error('SIMULATED_CRASH');
    const base = req.worktree.endsWith('fast') ? 1 : 2;
    return { samplesMs: Array.from({ length: req.runs }, (_, i) => base + (i % 5) * 0.001), heapUsedMb: base * 5, opsPerRun: 100 };
  });
  const exec = fakeExec((c) => {
    if (opts.execFail?.(c.cmd, c.args)) return { code: 1, stdout: 'FAIL tests/validation/contract.test.ts\nTests  1 failed | 9 passed' };
    if (c.args[0] === 'esbuild') return { stdout: 'x'.repeat(c.opts.cwd.endsWith('fast') ? 1024 : 4096) };
    return {};
  });
  const store = new RunStore(join(root, 'state'), 'run-1');
  const log = new MemoryLog();
  const pipeline = new DecisionPipeline({
    agent,
    gate,
    rules: { inspect: async () => ({ issues: [], cognitiveComplexity: 0 }) },
    git,
    bench,
    exec,
    store,
    log,
    workdir: join(root, 'work'),
    reportsDir: join(root, 'reports'),
    sandboxEnv: {},
    quick: true,
    now: () => new Date('2026-12-23T12:00:00Z'),
  });
  return { pipeline, agent, gate, bench, git, store, log, exec, root };
}

/** Runs the whole decision the way the Omega crew does. */
export async function runAll(h: Harness, d: Decision): Promise<void> {
  const rec = await h.pipeline.record(d, 'd.yaml');
  await h.pipeline.referee(d, rec);
  for (const c of d.contenders) await h.pipeline.contender(d, rec, c.id);
  await h.pipeline.contendersDone(rec);
  await h.pipeline.benchmark(d, rec);
  await h.pipeline.judge(d, rec);
}
