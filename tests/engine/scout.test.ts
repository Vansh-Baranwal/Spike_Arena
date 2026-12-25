import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FakeCodingAgent } from '../../src/adapters/coding-agent/fake.js';
import { parseDecision } from '../../src/core/schema/decision.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { BuildTask } from '../../src/adapters/coding-agent/types.js';
import { BENCH_RUNNER, CourseBuilder, courseFiles, coursePrompt, parseAudit, reviewFiles, skipTests } from '../../src/engine/scout/course.js';
import { criteriaOf, decisionId, decisionYaml, parsePlan, parseReply, pinPackages, planPrompt, scoutPlan, slug, type Plan } from '../../src/engine/scout/plan.js';
import { fakeExec } from '../fixtures/fakes.js';
import { FakeWorkspace } from '../fixtures/pipeline.js';

const plan: Plan = {
  question: 'Which CSV parser should we use?',
  job: 'Parses CSV text into rows.',
  rules: ['a,b gives [["a","b"]]', 'empty text gives []'],
  options: [
    { name: 'PapaParse', brief: 'Use papaparse.', package: 'papaparse' },
    { name: 'Hand written', brief: 'A small state machine.', package: '' },
  ],
  races: [{ name: 'Large file', what: '2,000 rows' }],
  cares: { speed: 40, size: 30, memory: 10, simplicity: 10, cleanliness: 10 },
};
const dir = (): Promise<string> => mkdtemp(join(tmpdir(), 'arena-scout-test-'));

describe('reading the scout', () => {
  it('finds the plan inside prose and code fences', () => {
    expect(parseReply(`Here you go:\n\`\`\`json\n${JSON.stringify(plan)}\n\`\`\``)).toEqual(plan);
    expect(() => parseReply('sorry')).toThrow('did not come back with a plan');
    expect(() => parseReply('{"question":"x"}')).toThrow('incomplete');
  });

  it('refuses package names that are not package names', () => {
    for (const bad of ['--global', 'a b', 'https://x.y/z.tgz', 'x;rm', '../x']) {
      expect(() => parsePlan({ ...plan, options: [{ ...plan.options[0], package: bad }, plan.options[1]] })).toThrow('npm package name');
    }
  });

  it('refuses plans that cannot be compared', () => {
    expect(() => parsePlan({ ...plan, options: [plan.options[0], plan.options[0]] })).toThrow('same name');
    expect(() => parsePlan({ ...plan, options: [plan.options[0]] })).toThrow();
    expect(() => parsePlan({ ...plan, cares: { speed: 0, size: 0, memory: 0, simplicity: 0, cleanliness: 0 } })).toThrow('has to matter');
  });

  it('gives the text to an agent that can only answer', async () => {
    const agent = new FakeCodingAgent(() => ({ finalText: JSON.stringify(plan) }));
    expect(await scoutPlan(agent, { input: 'csv?', dir: await dir() })).toEqual(plan);
    expect(agent.calls[0]).toMatchObject({ answerOnly: true });
    expect(planPrompt('x'.repeat(50_000)).length).toBeLessThan(16_000);
  });

  it('tries once more after a stall, but not when the question cannot be tested', async () => {
    const stalls = new FakeCodingAgent((_t, i) => (i === 0 ? { exitCode: 143, timedOut: true } : { finalText: JSON.stringify(plan) }));
    await expect(scoutPlan(stalls, { input: 'csv?', dir: await dir() })).resolves.toEqual(plan);
    const refuses = new FakeCodingAgent(() => ({ finalText: '{"problem":"A database needs a server."}' }));
    await expect(scoutPlan(refuses, { input: 'pg?', dir: await dir() })).rejects.toThrow('needs a server');
    expect(refuses.callCount).toBe(1);
    await expect(scoutPlan(refuses, { input: '  ', dir: await dir() })).rejects.toThrow('Write what');
  });
});

describe('from plan to decision file', () => {
  it('writes a file the engine accepts', () => {
    const yaml = decisionYaml(plan, 'csv-parser', { branch: 'arena/course/csv-parser' }, { papaparse: 'papaparse@5.7.2' });
    const d = parseDecision(yaml, { TARGET_REPO_URL: 'https://github.com/x/y' });
    expect(d.contenders).toEqual([
      { id: 'papaparse', brief: 'Use papaparse.', packages: ['papaparse@5.7.2'] },
      { id: 'hand-written', brief: 'A small state machine.' },
    ]);
    expect(d.benchmark.scenarios).toEqual(['large_file']);
    expect(d.target).toMatchObject({ base_ref: 'arena/course/csv-parser', interface: 'src/csv-parser/index.ts' });
  });

  it('text from a person cannot pull secrets out of the environment', () => {
    const yaml = decisionYaml({ ...plan, question: 'What is ${SONAR_TOKEN}?' }, 'x', { branch: 'b' }, {});
    const d = parseDecision(yaml, { TARGET_REPO_URL: 'https://github.com/x/y', SONAR_TOKEN: 'secret' });
    expect(d.question).not.toContain('secret');
  });

  it('makes weights add up to 100 whatever the sliders say', () => {
    for (const cares of [{ speed: 1, size: 1, memory: 1, simplicity: 0, cleanliness: 0 }, { speed: 100, size: 99, memory: 98, simplicity: 97, cleanliness: 1 }]) {
      expect(criteriaOf(cares).reduce((s, c) => s + c.weight, 0)).toBe(100);
    }
  });

  it('names decisions after what they are about, once', () => {
    expect(decisionId('Which library should parse CSV files?', [])).toBe('parse-csv-files');
    expect(decisionId('Which library should parse CSV files?', ['parse-csv-files'])).toBe('parse-csv-files-2');
    expect(decisionId('क्या?', [])).toBe('decision');
    expect(slug('  --Big Int (native)! ')).toBe('big-int-native');
  });

  it('pins versions, retries a bad connection and says so, and names a missing package', async () => {
    const env = {};
    await expect(pinPackages(plan, fakeExec(() => ({ stdout: '5.7.2\n' })), '.', env)).resolves.toEqual({ papaparse: 'papaparse@5.7.2' });
    const offline = fakeExec(() => ({ code: 1, stderr: 'ETIMEDOUT' }));
    await expect(pinPackages(plan, offline, '.', env)).rejects.toThrow('could not be reached');
    expect(offline.calls).toHaveLength(3);
    await expect(pinPackages(plan, fakeExec(() => ({ code: 1, stderr: 'npm error code E404' })), '.', env)).rejects.toThrow('no package called');
  });
});

describe('reviewing the course', () => {
  const good = {
    index: "export type Row = string[];\nexport { parse } from './impl.js';",
    impl: "import type { Row } from './index.js';\nexport const parse = (s: string): Row[] => [s.split(',')];",
    contract: "import { it } from 'vitest';\nimport { parse } from '../../src/csv/index.js';",
    holdout: "import { it } from 'vitest';\nimport { parse } from '../src/csv/index.js';",
    bench: "import { parse } from '../src/csv/index.js';\nexport const scenarios = {};",
  };

  it('accepts a neutral course and names what is wrong with others', () => {
    expect(reviewFiles('csv', good)).toBeUndefined();
    expect(reviewFiles('csv', { ...good, holdout: ' ' })).toContain('holdout/csv.holdout.test.ts is missing');
    expect(reviewFiles('csv', { ...good, index: 'export const parse = 1;' })).toContain('re-export');
    expect(reviewFiles('csv', { ...good, contract: `${good.contract}\nimport P from 'papaparse';` })).toContain('may not import papaparse');
    expect(reviewFiles('csv', { ...good, bench: `${good.bench}\nMath.random()` })).toContain('random() only');
  });

  it('tells the scout the rules, and only the engine times', () => {
    const prompt = coursePrompt('csv', plan, 'too few tests');
    expect(prompt).toContain('large_file: 2,000 rows');
    expect(prompt).toContain('too few tests');
    expect(BENCH_RUNNER).toContain('performance.now()');
  });
});

describe('building the course', () => {
  const files = {
    index: "export { parse } from './impl.js';",
    impl: 'export const parse = 1;',
    contract: "import { parse } from '../../src/csv/index.js';\nit('trailing newline', () => {});",
    holdout: "import { parse } from '../src/csv/index.js';",
    bench: "import { parse } from '../src/csv/index.js';\nexport const scenarios = {};",
  };

  /** A scout that writes good files, and auditors that answer from a script. */
  async function builder(audits: string[], over: { blankPasses?: boolean; runMs?: number } = {}) {
    const root = await dir();
    const git = new FakeWorkspace();
    const agent = new FakeCodingAgent(async (task: BuildTask) => {
      if (task.answerOnly) return { finalText: audits.shift() ?? '{"unfair":[]}' };
      for (const [key, file] of Object.entries(courseFiles('csv'))) {
        await mkdir(dirname(join(task.worktree, file)), { recursive: true });
        await writeFile(join(task.worktree, file), files[key as keyof typeof files]);
      }
      return {};
    });
    let blank = false;
    const exec = fakeExec((c) => {
      if (c.cmd === 'node') return { stdout: JSON.stringify({ samplesMs: [over.runMs ?? 5], heapUsedMb: 1, opsPerRun: 1 }) };
      if (c.args[1] !== 'run') return {};
      // the contract tests run twice per attempt: with the reference, then with the empty implementation
      if (c.args[2] === 'tests/csv') blank = !blank;
      const fails = c.args[2] === 'tests/csv' && !blank && !over.blankPasses;
      return fails ? { code: 1, stdout: 'Tests  9 failed' } : { stdout: 'Tests  9 passed (9)' };
    });
    const steps: string[] = [];
    const course = new CourseBuilder({ agent, git, exec, sandboxEnv: {}, workdir: root, logDir: join(root, 'log'), repoUrl: 'u', repoDir: join(root, 'repo'), onStep: (s, n) => steps.push(`${n} ${s}`) });
    return { course, git, agent, steps, root };
  }

  it('publishes a course that proves itself, with the reference implementation back in place', async () => {
    const b = await builder([]);
    await expect(b.course.build('csv', plan)).resolves.toMatchObject({ branch: 'arena/course/csv' });
    expect(b.git.pushes).toEqual(['arena/course/csv']);
    expect(b.steps).toEqual(['1 writing', '1 types', '1 tests', '1 hidden', '1 races', '1 ready']);
    expect(await readFile(join(b.root, 'course/csv/src/csv/impl.ts'), 'utf8')).toBe(files.impl);
    expect(await readFile(join(b.root, 'course/csv/bench/run.ts'), 'utf8')).toBe(BENCH_RUNNER);
  });

  const newline = '{"unfair":[{"test":"trailing newline","why":"open"}]}';

  it('keeps a test that only one auditor objects to', async () => {
    const b = await builder([newline]);
    await b.course.build('csv', plan);
    expect(await readFile(join(b.root, 'course/csv/tests/csv/contract.test.ts'), 'utf8')).toContain("it('trailing newline'");
  });

  it('switches a test off itself when two of three auditors call it unfair', async () => {
    const b = await builder(['{"unfair":[]}', newline, newline]);
    await b.course.build('csv', plan);
    expect(b.agent.calls.filter((c) => !c.answerOnly)).toHaveLength(1);
    expect(await readFile(join(b.root, 'course/csv/tests/csv/contract.test.ts'), 'utf8')).toContain("it.skip('trailing newline'");
  });

  it('goes back to the scout when the auditors name no real test', async () => {
    const vague = '{"unfair":[{"test":"the third one","why":"open"}]}';
    const b = await builder([vague, vague, vague]);
    await b.course.build('csv', plan);
    expect(b.agent.calls.filter((c) => !c.answerOnly)[1]!.prompt).toContain('the third one: open');
  });

  it('finds titles in any kind of quotes and leaves the rest alone', () => {
    const source = `it("a b", f); test('it\\'s c', f); it('a', f); describe('a b', g);`;
    expect(skipTests(source, ['a b', "it's c"])).toBe(`it.skip("a b", f); test.skip('it\\'s c', f); it('a', f); describe('a b', g);`);
  });

  it('publishes nothing when the tests are toothless, unmeasurable or cannot be audited', async () => {
    for (const [b, why] of [
      [await builder([], { blankPasses: true }), 'empty implementation'],
      [await builder([], { runMs: 0.0001 }), 'one run takes'],
      [await builder(['?', '?', '{"unfair":[]}']), 'checked for fairness'],
    ] as const) {
      await expect(b.course.build('csv', plan)).rejects.toThrow(why);
      expect(b.git.pushes).toEqual([]);
    }
  });

  it('stops at once, with the reason, when the model quota is used up', async () => {
    const b = await builder([]);
    const refuses = new FakeCodingAgent(() => ({ exitCode: 1, error: 'provider request failed: RESOURCE_EXHAUSTED' }));
    const course = new CourseBuilder({ agent: refuses, git: b.git, exec: fakeExec(), sandboxEnv: {}, workdir: b.root, logDir: b.root, repoUrl: 'u', repoDir: b.root, onStep: () => undefined });
    await expect(course.build('csv', plan)).rejects.toThrow('daily quota');
    await expect(scoutPlan(refuses, { input: 'csv?', dir: await dir() })).rejects.toThrow('daily quota');
    expect(refuses.callCount).toBe(2);
  });

  it('reads an audit, or says it could not', () => {
    expect(parseAudit('ok {"unfair":[{"test":"a","why":"b"}]}')).toEqual([{ test: 'a', why: 'b' }]);
    expect(parseAudit('no idea')).toBeUndefined();
  });
});
