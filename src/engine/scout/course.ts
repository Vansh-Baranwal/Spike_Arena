import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import * as z from 'zod';
import { parseBenchOutput } from '../../adapters/bench/runner.js';
import type { CodingAgent } from '../../adapters/coding-agent/types.js';
import type { Workspace } from '../../adapters/git/worktrees.js';
import type { ExecFn } from '../../adapters/process.js';
import { BUILD_CHECKS, HOLDOUT_CHECK, runCheck, type CheckSpec } from '../checks.js';
import { truncateFeedback } from '../prompt.js';
import { blankImpl, installDependencies } from '../workspace.js';
import { askAgent, scenarioName, ScoutError, type Plan } from './plan.js';

/** Steps the screen shows while the course is being set up. */
export type CourseStep = 'writing' | 'types' | 'tests' | 'hidden' | 'races' | 'ready';

export interface CourseDeps {
  agent: CodingAgent;
  git: Workspace;
  exec: ExecFn;
  sandboxEnv: NodeJS.ProcessEnv;
  workdir: string;
  logDir: string;
  repoUrl: string;
  repoDir: string;
  onStep: (step: CourseStep, attempt: number) => void;
}

export interface Course {
  id: string;
  branch: string;
  dir: string;
  /** Set when the course was laid in a copy of someone's project. */
  project?: { origin: string; path: string; target: string; entry: string; types: boolean; tests: boolean };
}

/** What a kind of course looks like: which files the scout writes, how they are checked and how they run. */
export interface Track {
  files: Record<string, string>;
  /** Written by the engine, so the scout cannot get them wrong. */
  engineFiles: Record<string, string>;
  /** Emptied for a moment to see whether the tests notice. */
  impl: string;
  blank: string;
  prompt(feedback?: string): string;
  review(files: Record<string, string>): string | undefined;
  /** Small repairs the engine makes itself instead of sending the scout back. */
  tidy?(files: Record<string, string>): Record<string, string>;
  typecheck?: CheckSpec;
  contract: CheckSpec;
  holdout: CheckSpec;
  /** Arguments of node for one workload. */
  race(scenario: string): string[];
  /** Runs once after the install, before the scout writes anything. */
  prepare?(dir: string): Promise<void>;
}

const MAX_ATTEMPTS = 3;
/** A test is dropped when at least this many of the independent readers call it unfair. */
const READERS = { ask: 3, agree: 2 } as const;
const MIN_TESTS = { contract: 5, holdout: 3 } as const;
/** One timed run must be long enough to measure and short enough to repeat a thousand times. */
const RUN_MS = { min: 0.01, max: 250 } as const;

type Files = Record<string, string>;
type SampleFiles = Record<'index' | 'impl' | 'contract' | 'holdout' | 'bench', string>;

export const courseFiles = (id: string): SampleFiles => ({
  index: `src/${id}/index.ts`,
  impl: `src/${id}/impl.ts`,
  contract: `tests/${id}/contract.test.ts`,
  holdout: `holdout/${id}.holdout.test.ts`,
  bench: `bench/${id}.ts`,
});

/** Timing is the engine's job: the scout only describes the workloads, it never holds the stopwatch. */
export const BENCH_RUNNER = `// Written by Spike Arena. Times one workload of one module and prints one JSON line.
const option = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(\`--\${name}\`);
  return process.argv[i + 1] && i > 0 ? process.argv[i + 1]! : fallback;
};

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Workload = { ops: number; run: () => unknown };
const seam = option('seam', '');
const scenario = option('scenario', '');
const { scenarios } = (await import(\`./\${seam}.js\`)) as { scenarios: Record<string, (random: () => number) => Workload> };
const make = scenarios[scenario];
if (!make) throw new Error(\`unknown scenario \${scenario}\`);
const { ops, run } = make(seeded(Number(option('seed', '1'))));

let sink: unknown;
for (let i = 0; i < Number(option('warmup', '5')); i++) sink = await run();
const samplesMs: number[] = [];
for (let i = 0; i < Number(option('runs', '10')); i++) {
  const start = performance.now();
  sink = await run();
  samplesMs.push(performance.now() - start);
}
(globalThis as { gc?: () => void }).gc?.();
const heapUsedMb = process.memoryUsage().heapUsed / 1024 / 1024;
console.log(JSON.stringify({ seam, scenario, runs: samplesMs.length, samplesMs, heapUsedMb, opsPerRun: ops, kept: sink === undefined ? 0 : 1 }));

export {};
`;

export function coursePrompt(id: string, plan: Plan, feedback?: string): string {
  const f = courseFiles(id);
  const lines = [
    'You are setting up a fair competition inside this git worktree. Several engineers will each implement the same',
    'TypeScript module in a different way. You write the shared interface, the tests and the workloads. You do not favour any option.',
    '',
    `Question: ${plan.question}`,
    `The module: ${plan.job}`,
    'Rules every option must follow:',
    ...plan.rules.map((r) => `- ${r}`),
    'Options that will compete (never mention or import them in what you write):',
    ...plan.options.map((o) => `- ${o.name}: ${o.brief}`),
    '',
    'Write exactly these five files and change nothing else:',
    `1. ${f.index} - types plus one re-export of the values from './impl.js', for example: export { parseCsv } from './impl.js';`,
    '   No logic here. Use only plain types, never a type from a library. One to four functions, or one small class factory.',
    `2. ${f.impl} - a plain, correct reference implementation without any npm package. It proves the tests can be passed; competitors never see it.`,
    `3. ${f.contract} - at least 8 vitest tests of the rules, importing only from 'vitest' and '../../src/${id}/index.js'.`,
    `4. ${f.holdout} - at least 5 more vitest tests with other inputs and edge cases of the SAME rules, importing only from 'vitest' and '../src/${id}/index.js'.`,
    '   Competitors cannot see them.',
    `5. ${f.bench} - workloads, importing only '../src/${id}/index.js'. Export exactly:`,
    '   export const scenarios: Record<string, (random: () => number) => { ops: number; run: () => unknown }>',
    '   Each function prepares its data once with random() (never Math.random or the clock), then returns run, which does ops operations',
    '   and returns a value that depends on the results. One run should take about 1 to 20 ms. run must be repeatable. Scenario keys:',
    ...plan.races.map((r) => `   - ${scenarioName(r)}: ${r.what}`),
    '',
    'Both test files may only check results that the rules above state or plainly imply. Where the rules leave a case open',
    '(for example a trailing newline, or whitespace nobody mentioned), do not test it: good libraries differ there, and your',
    'reference implementation is not the standard. If you run out of cases, use different values for the same rules.',
    'Test results, not wording: do not compare exact error messages, object key order or class names unless a rule says so.',
    'All dependencies are installed. Do not run npm install. bench/run.ts does the timing; do not change it.',
    `Before you finish, run: npx tsc --noEmit, npx vitest run tests/${id}, npx vitest run holdout/${id}. Fix every failure.`,
  ];
  if (feedback) lines.push('', 'Your last version was rejected. The files are still there. Fix exactly this:', truncateFeedback(feedback));
  return `${lines.join('\n')}\n`;
}

/** Asks a fresh pair of eyes, which sees only the rules and the tests, for tests that go beyond the rules. */
export function auditPrompt(plan: Plan, contract: string, holdout: string): string {
  return `You check that a competition is fair. Different existing libraries must pass these tests of one TypeScript module.
The module: ${plan.job}
The rules, which are all the competitors were promised:
${plan.rules.map((r, i) => `${i + 1}. ${r}`).join('\n')}

Go through every test. Call a test unfair ONLY when a popular, correct library is known to give a different result for that
exact input AND no rule settles it. Typical unfair cases: a trailing newline, an empty line, \\r\\n line endings, trimming of
whitespace, turning text into numbers, exact error text, unspecified order or rounding.
These are fair, so leave them out: a rule with other values, two rules combined, the plain simple case of a rule (one item,
one row, an empty item between two others), and anything where you can only say that the rules "do not explicitly mention" it.
Most tests are normally fair.

<<<
${contract}
${holdout}
>>>

Reply with ONE JSON object and nothing else: {"unfair": [{"test": "<its exact title, the first argument of it()>", "why": "<the open case, and the different result a popular library gives>"}]}
Use an empty list when all tests are fair.`;
}

const AuditSchema = z.object({ unfair: z.array(z.object({ test: z.string(), why: z.string() })) });

export type Unfair = z.infer<typeof AuditSchema>['unfair'][number];

/** Undefined when the answer cannot be read. */
export function parseAudit(reply: string): Unfair[] | undefined {
  try {
    const parsed = AuditSchema.safeParse(JSON.parse(reply.slice(reply.indexOf('{'), reply.lastIndexOf('}') + 1)));
    return parsed.success ? parsed.data.unfair : undefined;
  } catch {
    return undefined;
  }
}

/** The tests that at least `votes` readers call unfair. */
export function agreed(answers: readonly Unfair[][], votes: number): Unfair[] {
  const byTitle = new Map(answers.flat().map((u) => [u.test.trim(), u]));
  return [...byTitle].filter(([title]) => answers.filter((a) => a.some((u) => u.test.trim() === title)).length >= votes).map(([, u]) => u);
}

/** Switches the named tests off. Rewriting them would only give the scout a new chance to invent rules. */
export function skipTests(source: string, titles: readonly string[]): string {
  const wanted = new Set(titles.map((t) => t.trim()));
  return source.replace(/\b(it|test)(\s*\(\s*)(['"`])((?:\\.|(?!\3).)*)\3/g, (whole, fn: string, open: string, quote: string, title: string) =>
    wanted.has(title.replace(/\\(.)/g, '$1').trim()) ? `${fn}.skip${open}${quote}${title}${quote}` : whole,
  );
}

const passedTests = (output: string): number => Number(/Tests\s+(\d+) passed/.exec(output)?.[1] ?? 0);

export const importsOf = (source: string): string[] => [...source.matchAll(/(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1] ?? '');

/** The rules of the files themselves, checked before anything runs. Returns what is wrong, or undefined. */
export function reviewFiles(id: string, files: SampleFiles): string | undefined {
  const names = courseFiles(id);
  for (const [key, name] of Object.entries(names)) if (!files[key as keyof SampleFiles].trim()) return `${name} is missing or empty.`;
  if (!/export\s*\{[^}]+\}\s*from\s*['"]\.\/impl\.js['"]/.test(files.index)) return `${names.index} must re-export its values from './impl.js'.`;
  const allowed: Record<keyof SampleFiles, string[]> = {
    index: ['./impl.js'],
    impl: ['./index.js'],
    contract: ['vitest', `../../src/${id}/index.js`],
    holdout: ['vitest', `../src/${id}/index.js`],
    bench: [`../src/${id}/index.js`],
  };
  for (const [key, ok] of Object.entries(allowed)) {
    const bad = importsOf(files[key as keyof SampleFiles]).filter((i) => !ok.includes(i) && !(key === 'impl' && i.startsWith('node:')));
    if (bad.length > 0) return `${names[key as keyof SampleFiles]} may not import ${bad.join(', ')}.`;
  }
  return reviewBench(names.bench, files.bench);
}

export function reviewBench(name: string, source: string): string | undefined {
  if (/\bimport\s*\(/.test(source)) return `${name} must import the module once at the top; loading it inside run would be timed.`;
  if (/Math\.random|Date\.now|performance\.now/.test(source)) return `${name} must use random() only, not Math.random or a clock.`;
  return undefined;
}

/** A course in the sample repository: a small module of its own under src/<id>. */
export function sampleTrack(id: string, plan: Plan): Track {
  const f = courseFiles(id);
  const suite = (name: string): CheckSpec => ({ ...HOLDOUT_CHECK, name, args: ['vitest', 'run', name] });
  return {
    files: f,
    engineFiles: { 'bench/run.ts': BENCH_RUNNER },
    impl: f.impl,
    blank: blankImpl({ name: id, interfaceFile: f.index, implFile: f.impl }),
    prompt: (feedback) => coursePrompt(id, plan, feedback),
    review: (files) => reviewFiles(id, files as SampleFiles),
    typecheck: BUILD_CHECKS[1]!,
    contract: suite(`tests/${id}`),
    holdout: suite(`holdout/${id}`),
    race: (scenario) => ['--expose-gc', '--import', 'tsx', 'bench/run.ts', '--seam', id, '--scenario', scenario, '--runs', '5', '--warmup', '3', '--seed', '1'],
  };
}

export class CourseBuilder {
  constructor(private readonly deps: CourseDeps) {}

  private check(dir: string, spec: CheckSpec): ReturnType<typeof runCheck> {
    return runCheck(this.deps.exec, dir, spec, this.deps.sandboxEnv);
  }

  /** Writes, proves and publishes the course. The branch it returns is what every contender starts from. */
  async build(id: string, plan: Plan, track: Track = sampleTrack(id, plan)): Promise<Course> {
    const { git, repoUrl, repoDir, workdir } = this.deps;
    const branch = `arena/course/${id}`;
    const dir = join(workdir, 'course', id);
    await git.ensureClone(repoUrl, repoDir);
    await git.createWorktree(repoDir, 'main', branch, dir);
    await this.writeEngineFiles(track, dir);
    const installed = await installDependencies(this.deps.exec, dir, [], this.deps.sandboxEnv);
    if (!installed.ok) throw new ScoutError(`npm install failed: ${installed.output.slice(-300)}`);
    await track.prepare?.(dir);

    let feedback: string | undefined;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      this.deps.onStep('writing', attempt);
      const res = await askAgent(this.deps.agent, { worktree: dir, prompt: track.prompt(feedback), timeoutSec: 900, logDir: this.deps.logDir, attempt });
      feedback = await this.prove(track, plan, dir, attempt);
      if (!feedback) return this.publish(id, plan, dir, branch, attempt);
      if (res.error) feedback = `${feedback}\n(${res.error})`;
    }
    throw new ScoutError(`The scout could not set up a fair course in ${MAX_ATTEMPTS} tries. Last problem: ${feedback?.split('\n')[0] ?? 'unknown'}`);
  }

  private async writeEngineFiles(track: Track, dir: string): Promise<void> {
    for (const [file, content] of Object.entries(track.engineFiles)) {
      await mkdir(dirname(join(dir, file)), { recursive: true });
      await writeFile(join(dir, file), content, 'utf8');
    }
  }

  private async read(track: Track, dir: string): Promise<Files> {
    const entries = Object.entries(track.files).map(async ([key, file]) => [key, await readFile(join(dir, file), 'utf8').catch(() => '')] as const);
    return Object.fromEntries(await Promise.all(entries));
  }

  /** Everything the arena relies on, checked by the engine and not taken from the scout's word. */
  private async prove(track: Track, plan: Plan, dir: string, attempt: number): Promise<string | undefined> {
    const written = await this.read(track, dir);
    const files = track.tidy?.(written) ?? written;
    for (const [key, file] of Object.entries(track.files)) if (files[key] !== written[key]) await writeFile(join(dir, file), files[key] ?? '', 'utf8');
    const wrong = track.review(files);
    if (wrong) return wrong;
    await this.undoOthers(track, dir);
    this.deps.onStep('types', attempt);
    if (track.typecheck) {
      const types = await this.check(dir, track.typecheck);
      if (!types.ok) return `npx tsc --noEmit failed:\n${types.output}`;
    }
    this.deps.onStep('tests', attempt);
    const tests = await this.suite(dir, track.contract, MIN_TESTS.contract);
    if (tests) return tests;
    this.deps.onStep('hidden', attempt);
    const hidden = await this.suite(dir, track.holdout, MIN_TESTS.holdout);
    if (hidden) return hidden;
    const toothless = await this.toothless(track, dir);
    if (toothless) return toothless;
    const unfair = await this.dropUnfair(track, plan, dir, attempt);
    if (unfair) return unfair;
    this.deps.onStep('races', attempt);
    return this.races(track, plan, dir);
  }

  /** Whatever else the scout touched goes back to how the engine left it. */
  private async undoOthers(track: Track, dir: string): Promise<void> {
    await this.deps.git.restorePaths(dir, 'main', ['.']);
    const keep = Object.values(track.files).flatMap((f) => ['-e', `/${f}`]);
    await this.deps.exec('git', ['clean', '-fdq', ...keep], { cwd: dir, timeoutMs: 60_000 });
    await this.writeEngineFiles(track, dir);
  }

  private async suite(dir: string, spec: CheckSpec, min: number): Promise<string | undefined> {
    const filter = spec.name;
    const res = await this.check(dir, spec);
    if (!res.ok) return `The code that is there now fails the ${filter} tests:\n${res.output}`;
    const n = passedTests(res.output);
    return n < min ? `${filter} has only ${n} tests; at least ${min} are needed.` : undefined;
  }

  /** Audits the tests and switches the unfair ones off. Too few left means the scout has to write more. */
  private async dropUnfair(track: Track, plan: Plan, dir: string, attempt: number): Promise<string | undefined> {
    const f = track.files;
    const files = await this.read(track, dir);
    const unfair = await this.audit(plan, files, dir, attempt);
    if (unfair.length === 0) return undefined;
    const list = unfair.map((u) => `- ${u.test}: ${u.why}`).join('\n');
    const titles = unfair.map((u) => u.test);
    const [contract, holdout] = [skipTests(files.contract ?? '', titles), skipTests(files.holdout ?? '', titles)];
    if (contract === files.contract && holdout === files.holdout) return `These tests demand results the rules do not decide. Delete them:\n${list}`;
    await writeFile(join(dir, f.contract ?? ''), contract, 'utf8');
    await writeFile(join(dir, f.holdout ?? ''), holdout, 'utf8');
    const few = (await this.suite(dir, track.contract, MIN_TESTS.contract)) ?? (await this.suite(dir, track.holdout, MIN_TESTS.holdout));
    return few && `${few}\nThese decide cases the rules leave open, so they were switched off:\n${list}\nDelete them and add tests that use other values for the same rules.`;
  }

  /** Several independent readings at once: one alone overlooks cases or gets pedantic, so two have to agree. */
  private async audit(plan: Plan, files: Files, dir: string, attempt: number): Promise<Unfair[]> {
    const read = async (_: unknown, reader: number): Promise<Unfair[] | undefined> => {
      const logDir = join(this.deps.logDir, `audit-${attempt}-${reader + 1}`);
      const res = await askAgent(this.deps.agent, { worktree: dir, prompt: auditPrompt(plan, files.contract ?? '', files.holdout ?? ''), timeoutSec: 90, logDir, attempt: 1, answerOnly: true });
      return res.exitCode === 0 ? parseAudit(res.finalText) : undefined;
    };
    const answers = (await Promise.all(Array.from({ length: READERS.ask }, read))).filter((a) => a !== undefined);
    if (answers.length < READERS.agree) throw new ScoutError('The tests could not be checked for fairness, because the model did not answer. Try again.');
    return agreed(answers, READERS.agree);
  }

  /** Tests that pass without an implementation would let anything through. */
  private async toothless(track: Track, dir: string): Promise<string | undefined> {
    const file = join(dir, track.impl);
    const impl = await readFile(file, 'utf8');
    await writeFile(file, track.blank, 'utf8');
    const res = await this.check(dir, track.contract);
    await writeFile(file, impl, 'utf8');
    return res.ok ? `${track.files.contract} passes even with an empty implementation. The tests must call the module.` : undefined;
  }

  private async races(track: Track, plan: Plan, dir: string): Promise<string | undefined> {
    for (const scenario of plan.races.map(scenarioName)) {
      const res = await this.deps.exec('node', track.race(scenario), { cwd: dir, timeoutMs: 60_000, env: this.deps.sandboxEnv });
      if (res.code !== 0) return `Scenario ${scenario} in ${track.files.bench} failed:\n${res.timedOut ? 'it took longer than a minute' : res.stderr.slice(-1500)}`;
      const samples = [...parseBenchOutput(res.stdout).samplesMs].sort((a, b) => a - b);
      const middle = samples[Math.floor(samples.length / 2)] ?? 0;
      if (middle < RUN_MS.min || middle > RUN_MS.max) return `Scenario ${scenario}: one run takes ${middle.toFixed(3)} ms. Change its amount of work so one run takes about 1 to 20 ms.`;
    }
    return undefined;
  }

  private async publish(id: string, plan: Plan, dir: string, branch: string, attempt: number): Promise<Course> {
    await this.deps.git.commitAll(dir, `arena: course for "${plan.question}"`);
    await this.deps.git.push(dir, branch);
    await this.deps.git.fetch(this.deps.repoDir);
    this.deps.onStep('ready', attempt);
    return { id, branch, dir };
  }
}

/** Saves a decision file under decisions/scouted/, where night mode does not pick it up by itself. */
export async function saveDecision(root: string, id: string, yaml: string): Promise<string> {
  const file = join(root, 'decisions', 'scouted', `${id}.spike.yaml`);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, yaml, 'utf8');
  return file;
}
