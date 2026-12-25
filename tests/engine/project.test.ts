import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { BenchRunner } from '../../src/adapters/bench/runner.js';
import { FakeCodingAgent } from '../../src/adapters/coding-agent/fake.js';
import type { BuildTask } from '../../src/adapters/coding-agent/types.js';
import { GitWorktrees } from '../../src/adapters/git/worktrees.js';
import { realExec } from '../../src/adapters/process.js';
import { FakeQualityGate } from '../../src/adapters/quality-gate/fake.js';
import { LocalSonarRules } from '../../src/adapters/quality-gate/sonar-rules.js';
import { parseDecision, type Decision } from '../../src/core/schema/decision.js';
import { scrubbedEnv } from '../../src/engine/checks.js';
import { DecisionPipeline } from '../../src/engine/pipeline.js';
import { applyChanges, changesOf, saveTo } from '../../src/engine/project/apply.js';
import { buildProjectCourse, lookAt } from '../../src/engine/project/course.js';
import { decisionYaml, scoutPlan } from '../../src/engine/scout/plan.js';
import { RunStore, type DecisionRecord } from '../../src/engine/store/run-store.js';
import { MemoryLog } from '../fixtures/pipeline.js';

const SHOP: Record<string, string> = {
  'package.json': JSON.stringify({ name: 'shop', type: 'module', scripts: { test: 'node check.js' } }, null, 2),
  'check.js': "import { readFileSync } from 'node:fs';\nif (!readFileSync('src/search/index.ts', 'utf8').includes('export function search')) process.exit(1);\n",
  'tsconfig.json': JSON.stringify({ compilerOptions: { module: 'esnext', moduleResolution: 'bundler', paths: { '@/*': ['./src/*'] } } }),
  // Windows line endings have to survive the whole trip
  'src/search/index.ts': "import { fold } from '@/text';\r\nexport function search(names: string[], q: string): string[] {\r\n  const out: string[] = [];\r\n  for (const n of names) if (fold(n).includes(fold(q))) out.push(n);\r\n  return out;\r\n}\r\n",
  'src/search/search.test.ts': 'the own test of the project\n',
  'src/text.ts': 'export const fold = (s: string): string => s.toLowerCase();\n',
  'src/app.ts': "import { search } from '@/search';\nconsole.log(search(['a'], 'a'));\n",
  '.gitignore': 'dist\n!.env\n',
  '.env': 'SHOP_TOKEN=very-secret\n',
  'dist/big.js': 'x',
};
const FAST = "import { fold } from '../text';\r\n\r\nexport function search(names: string[], q: string): string[] {\r\n  const wanted = fold(q);\r\n  return names.filter((n) => fold(n).includes(wanted));\r\n}\r\n";

const PLAN = {
  question: 'How should the shop search?', job: 'Finds names.', rules: ['search(["Ann"], "an") is ["Ann"]', 'no hit gives []'],
  options: [{ name: 'Filter', brief: 'Fold the query once.', package: '' }, { name: 'Cheat', brief: 'Bends the rules.', package: '' }],
  races: [{ name: 'Many names', what: '5000 names' }], cares: { speed: 60, size: 20, memory: 0, simplicity: 10, cleanliness: 10 },
};
const tests = (n: number, tag: string): string =>
  `import { describe, it, expect } from 'vitest';\nimport { search } from '../src/search/index.js';\ndescribe('${tag}', () => {\n${Array.from({ length: n }, (_, i) => `  it('${tag} ${i}', () => expect(search(['Ann${i}', 'Bob'], 'AN')).toEqual(['Ann${i}']));`).join('\n')}\n});\n`;
const BENCH = "import { search } from '../src/search/index.js';\nexport const scenarios = { many_names: (random: () => number) => { const names = Array.from({ length: 5000 }, () => String(random())); return { ops: 1, run: () => search(names, '12').length }; } };\n";

const put = async (root: string, file: string, content: string): Promise<void> => {
  await mkdir(dirname(join(root, file)), { recursive: true });
  await writeFile(join(root, file), content);
};

/** Plays the scout and every contender. */
async function act(task: BuildTask): Promise<{ finalText?: string }> {
  if (task.prompt.includes('You are the scout')) return { finalText: JSON.stringify(PLAN) };
  if (task.prompt.includes('You check that a competition is fair')) return { finalText: '{"unfair": []}' };
  if (task.prompt.includes('You are setting up a fair competition')) {
    await put(task.worktree, '.arena-course/contract.arena.ts', tests(8, 'seen'));
    await put(task.worktree, '.arena-course/holdout.arena.ts', tests(5, 'unseen'));
    await put(task.worktree, '.arena-course/bench.ts', BENCH);
    return {};
  }
  if (existsSync(join(task.worktree, '.arena-course/holdout.arena.ts'))) throw new Error('the hidden tests were visible');
  if (task.prompt.includes('Your option: filter')) await put(task.worktree, 'src/search/index.ts', FAST);
  else {
    // right results, but it leans on a package only the arena has, and edits what is not its own
    await put(task.worktree, 'src/search/index.ts', `import 'zod';\n${FAST}`);
    await put(task.worktree, 'src/search/search.test.ts', 'gone');
    await put(task.worktree, 'src/text.ts', 'export const fold = () => "";');
  }
  return {};
}

describe('a contest inside a real project', () => {
  let root = '';
  let shop = '';
  let decision: Decision;
  let rec: DecisionRecord;
  let log: MemoryLog;
  const reports = (): string => join(root, 'reports', 'run-1', decision.id);

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'arena-project-'));
    shop = join(root, 'my shop');
    for (const [f, c] of Object.entries(SHOP)) await put(shop, f, c);
    const workdir = join(root, 'work');
    const agent = new FakeCodingAgent(act);
    const sandboxEnv = scrubbedEnv(process.env);
    const seen = await lookAt(realExec, workdir, shop, 'src\\search\\');
    expect(seen).toMatchObject({ target: 'src/search', entry: 'src/search/index.ts', usedBy: ['src/app.ts'], isNew: false, hasTests: true });
    const plan = await scoutPlan(agent, { input: 'faster search', dir: join(root, 'scout'), survey: seen });
    expect(plan.options.map((o) => o.name)).toEqual(['Current code', 'Filter', 'Cheat']);
    const course = await buildProjectCourse({ agent, git: new GitWorktrees(realExec), exec: realExec, sandboxEnv, workdir, logDir: join(root, 'log'), onStep: () => undefined }, 'shop-search', plan);
    expect(course.project).toMatchObject({ target: 'src/search', tests: true });
    decision = parseDecision(decisionYaml(plan, 'shop-search', course, {}), {});
    decision.budgets.tirion_max_attempts = 1;
    log = new MemoryLog();
    const pipeline = new DecisionPipeline({
      agent, gate: new FakeQualityGate(() => { throw new Error('nothing may be uploaded'); }), rules: new LocalSonarRules(), git: new GitWorktrees(realExec),
      bench: new BenchRunner(realExec, 60_000, sandboxEnv), exec: realExec, store: new RunStore(join(root, 'state'), 'run-1'), log,
      workdir, reportsDir: join(root, 'reports'), sandboxEnv, quick: true,
    });
    rec = await pipeline.record(decision, 'd.yaml');
    await pipeline.referee(decision, rec);
    for (const c of decision.contenders) await pipeline.contender(decision, rec, c.id);
    await pipeline.contendersDone(rec);
    await pipeline.benchmark(decision, rec);
    await pipeline.judge(decision, rec);
  }, 240_000);

  it('races the present code against the options and puts the cheat out', () => {
    const states = Object.fromEntries(Object.values(rec.contenders).map((c) => [c.id, c.state]));
    expect(states, log.lines.join('\n')).toEqual({ 'current-code': 'DONE', filter: 'DONE', cheat: 'DISQUALIFIED' });
    expect(rec.contenders.cheat?.disqualifiedReason).toContain('zod');
    expect(rec.contenders.filter?.builds[0]?.checks).toMatchObject({ install: { ok: true }, contract: { ok: true }, project: { ok: true }, holdout: { ok: true }, gate: { ok: true } });
    expect(rec.contenders.filter?.bundleKb).toBeGreaterThan(0);
    expect(rec.verdict?.scores.map((s) => s.id).sort(), JSON.stringify([rec.verdict, log.lines.slice(-12)], null, 1)).toEqual(['current-code', 'filter']);
  });

  it('leaves the project as it was and never copies a secret', async () => {
    for (const [f, c] of Object.entries(SHOP)) expect(await readFile(join(shop, f), 'utf8')).toBe(c);
    expect(existsSync(join(shop, '.git'))).toBe(false);
    const copied = execFileSync('git', ['ls-tree', '-r', '--name-only', 'origin/main'], { cwd: rec.contenders.filter!.worktree, encoding: 'utf8' }).split('\n');
    expect(copied).toContain('src/app.ts');
    expect(copied.filter((f) => f.startsWith('.env') || f.startsWith('dist'))).toEqual([]);
  });

  it('shows and applies exactly the winning change, with a way back', async () => {
    const changes = await changesOf(realExec, decision, rec.contenders.filter!);
    expect(changes).toEqual([{ path: 'src/search/index.ts', before: SHOP['src/search/index.ts'], after: FAST }]);
    expect(await readFile(join(reports(), 'filter.patch'), 'utf8')).toContain('+  const wanted = fold(q);');
    await saveTo(realExec, rec.contenders.filter!, join(root, 'elsewhere'));
    expect(await readFile(join(root, 'elsewhere/src/search/index.ts'), 'utf8')).toBe(FAST);
    expect(existsSync(join(root, 'elsewhere/.arena-course'))).toBe(false);
    await expect(saveTo(realExec, rec.contenders.filter!, join(root, 'elsewhere'))).rejects.toThrow('not empty');

    await put(shop, 'src/search/index.ts', 'edited meanwhile');
    await expect(applyChanges(shop, changes, join(root, 'backup'))).rejects.toThrow('after the contest began');
    expect(await readFile(join(shop, 'src/search/index.ts'), 'utf8')).toBe('edited meanwhile');
    await put(shop, 'src/search/index.ts', SHOP['src/search/index.ts']!);
    const done = await applyChanges(shop, changes, join(root, 'backup'));
    expect(done).toMatchObject({ files: ['src/search/index.ts'], install: false });
    expect(await readFile(join(shop, 'src/search/index.ts'), 'utf8')).toBe(FAST);
    expect(await readFile(join(root, 'backup/src/search/index.ts'), 'utf8')).toBe(SHOP['src/search/index.ts']);
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  });
});
