import type { ExecFn } from '../../adapters/process.js';
import { runCheck, type CheckSpec } from '../checks.js';
import { truncateFeedback } from '../prompt.js';
import { BENCH_RUNNER, CourseBuilder, importsOf, reviewBench, type Course, type CourseDeps, type Track } from '../spiky/course.js';
import { scenarioName, SpikyError, type Plan } from '../spiky/plan.js';
import { CONTRACT, HOLDOUT, OWN_TESTS, quietEnv, typecheckOf } from './ground.js';
import { snapshot } from './snapshot.js';
import { survey, type Survey } from './survey.js';
import { COURSE, COURSE_FILES, TSX_URL, VITEST_CONFIG } from './tools.js';

/** "src/search/index.ts" -> "../src/search/index.js", as the arena's files import it */
const importPath = (entry: string): string => `../${entry.replace(/\.(m|c)?tsx?$/, (_, kind: string | undefined) => `.${kind ?? ''}js`)}`;

export function projectCoursePrompt(plan: Plan, s: Survey, feedback?: string): string {
  const from = importPath(s.entry);
  const lines = [
    'You are setting up a fair competition inside this copy of a real project. Several engineers will each rework the same part of',
    'it in a different way. You write the tests and the workloads. You do not favour any option.',
    '',
    `Question: ${plan.question}`,
    `The part: ${s.target}, imported through ${s.entry}. ${plan.job}`,
    ...(s.usedBy.length > 0 ? [`Used by: ${s.usedBy.slice(0, 20).join(', ')}`] : []),
    'Rules every option must follow:',
    ...plan.rules.map((r) => `- ${r}`),
    'Options that will compete (never mention or import them in what you write):',
    ...plan.options.filter((o) => !o.current).map((o) => `- ${o.name}: ${o.brief}`),
    '',
    `Write exactly these files and change nothing else in the project:`,
    ...(s.isNew
      ? [`0. ${s.entry} - a plain, correct version without any new npm package, in the module style of this project. One to four exported functions, or one small class. Competitors start from it and rework it.`]
      : [`Read ${s.entry} and the files that use it first. The code that is there now must pass every test you write.`]),
    `1. ${COURSE_FILES.contract} - at least 8 vitest tests of the rules.`,
    `2. ${COURSE_FILES.holdout} - at least 5 more vitest tests with other inputs and edge cases of the SAME rules. Competitors cannot see them.`,
    `   Both import only from '${from}'. describe, it, expect, beforeEach and vi are global: do not import vitest.`,
    `3. ${COURSE_FILES.bench} - workloads, importing only '${from}'. Export exactly:`,
    '   export const scenarios: Record<string, (random: () => number) => { ops: number; run: () => unknown }>',
    '   Each function prepares its data once with random() (never Math.random or the clock), then returns run, which does ops operations',
    '   and returns a value that depends on the results. One run should take about 1 to 20 ms. run must be repeatable. Scenario keys:',
    ...plan.races.map((r) => `   - ${scenarioName(r)}: ${r.what}`),
    '',
    'The tests may only check results that the rules above state or plainly imply, through the exports of that one file. Where the',
    'rules leave a case open, do not test it: correct options differ there. If you run out of cases, use different values for the',
    'same rules. Test results, not wording: no exact error messages, object key order or class names unless a rule says so.',
    'All dependencies are installed. Do not run npm install.',
    `Before you finish, run: ${[CONTRACT.cmd, ...CONTRACT.args.slice(0, -1)].map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ').replace(/\\/g, '/')} . Fix every failure in what you wrote.`,
  ];
  if (feedback) lines.push('', 'Your last version was rejected. The files are still there. Fix exactly this:', truncateFeedback(feedback));
  return `${lines.join('\n')}\n`;
}

const VITEST_IMPORT = /^\s*import\s*(?:type\s*)?\{[^}]*\}\s*from\s*['"]vitest['"];?[ \t]*\r?\n?/gm;

export function reviewProjectFiles(s: Survey, files: Record<string, string>): string | undefined {
  const names: Record<string, string> = { contract: COURSE_FILES.contract, holdout: COURSE_FILES.holdout, bench: COURSE_FILES.bench, ...(s.isNew ? { entry: s.entry } : {}) };
  for (const [key, name] of Object.entries(names)) if (!files[key]?.trim()) return `${name} is missing or empty.`;
  const from = importPath(s.entry);
  const same = new Set([from, `../${s.entry}`, from.replace(/\.\w+$/, ''), from.replace(/\/index\.\w+$/, '')]);
  for (const key of ['contract', 'holdout', 'bench']) {
    const bad = importsOf(files[key] ?? '').filter((i) => !same.has(i));
    if (bad.length > 0) return `${names[key]} may not import ${bad.join(', ')}. Import only '${from}'.`;
  }
  return reviewBench(COURSE_FILES.bench, files.bench ?? '');
}

/** What the project's own checks say before anyone changes anything. Only what passes now can be asked of an option. */
export interface Health {
  types: boolean;
  tests: boolean;
}

export function projectTrack(plan: Plan, s: Survey, health: Health, exec: ExecFn, env: NodeJS.ProcessEnv): Track {
  const passes = async (dir: string, spec: CheckSpec): Promise<boolean> => (await runCheck(exec, dir, spec, env)).ok;
  return {
    files: { ...(s.isNew ? { entry: s.entry } : {}), contract: COURSE_FILES.contract, holdout: COURSE_FILES.holdout, bench: COURSE_FILES.bench },
    engineFiles: { [COURSE_FILES.runner]: BENCH_RUNNER, [COURSE_FILES.config]: VITEST_CONFIG },
    impl: s.entry,
    blank: 'export {};\n',
    prompt: (feedback) => projectCoursePrompt(plan, s, feedback),
    review: (files) => reviewProjectFiles(s, files),
    tidy: (files) => ({ ...files, contract: (files.contract ?? '').replace(VITEST_IMPORT, ''), holdout: (files.holdout ?? '').replace(VITEST_IMPORT, '') }),
    contract: CONTRACT,
    holdout: HOLDOUT,
    race: (scenario) => ['--expose-gc', '--import', TSX_URL, COURSE_FILES.runner, '--seam', 'bench', '--scenario', scenario, '--runs', '5', '--warmup', '3', '--seed', '1'],
    prepare: async (dir) => {
      health.types = s.hasTypes && (await passes(dir, typecheckOf(dir)));
      health.tests = s.hasTests && (await passes(dir, OWN_TESTS));
    },
  };
}

export type ProjectDeps = Omit<CourseDeps, 'repoUrl' | 'repoDir'>;

/** Photographs the project, then lays the course in a copy of it. */
export async function buildProjectCourse(deps: ProjectDeps, id: string, plan: Plan): Promise<Course> {
  if (!plan.project) throw new SpikyError('This plan has no project.');
  const shot = await snapshot(deps.exec, deps.workdir, plan.project.path);
  if (shot.files.some((f) => f.startsWith(`${COURSE}/`))) throw new SpikyError(`The project already has a folder ${COURSE}. Rename it first.`);
  const s = await survey(plan.project.path, plan.project.target, shot.files);
  const env = quietEnv(deps.sandboxEnv);
  const health: Health = { types: false, tests: false };
  const builder = new CourseBuilder({ ...deps, sandboxEnv: env, repoUrl: shot.origin, repoDir: shot.repo });
  const course = await builder.build(id, plan, projectTrack(plan, s, health, deps.exec, env));
  return { ...course, project: { origin: shot.origin.replace(/\\/g, '/'), path: s.path, target: s.target, entry: s.entry, ...health } };
}

/** Reads the project for the plan. Nothing is built or changed. */
export async function lookAt(exec: ExecFn, workdir: string, path: string, target: string): Promise<Survey> {
  const { files } = await snapshot(exec, workdir, path);
  return survey(path, target, files);
}
