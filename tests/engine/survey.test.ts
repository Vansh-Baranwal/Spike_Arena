import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LocalSonarRules, newIssues, rulesGate } from '../../src/adapters/quality-gate/sonar-rules.js';
import { borrowedPackages, changedManifest, mayChange } from '../../src/engine/project/ground.js';
import { reviewProjectFiles } from '../../src/engine/project/course.js';
import { readPackage, survey, targetIn } from '../../src/engine/project/survey.js';
import { parseReply, projectPlanPrompt } from '../../src/engine/scout/plan.js';

async function project(files: Record<string, string>): Promise<{ root: string; names: string[] }> {
  const root = await mkdtemp(join(tmpdir(), 'arena-survey-'));
  const all = { 'package.json': '{"dependencies":{"left":"1"}}', ...files };
  for (const [f, c] of Object.entries(all)) {
    await mkdir(dirname(join(root, f)), { recursive: true });
    await writeFile(join(root, f), c);
  }
  return { root, names: Object.keys(all) };
}

describe('choosing the target', () => {
  it('accepts what people type and refuses what is not theirs to change', () => {
    const root = process.platform === 'win32' ? 'C:\\shop' : '/shop';
    expect(targetIn(root, './src\\search/')).toBe('src/search');
    expect(targetIn(root, join(root, 'src', 'a.ts'))).toBe('src/a.ts');
    for (const bad of ['', '.', '..', '../other', 'src/../../x', 'node_modules/x', '.git']) expect(() => targetIn(root, bad), bad).toThrow();
  });

  it('explains what is wrong with a folder', async () => {
    await expect(readPackage('shop')).rejects.toThrow('full address');
    await expect(readPackage(join(tmpdir(), 'nope-nope'))).rejects.toThrow('no folder');
    await expect(readPackage(await mkdtemp(join(tmpdir(), 'arena-empty-')))).rejects.toThrow('package.json');
    await expect(readPackage((await project({ 'package.json': '{' })).root)).rejects.toThrow('cannot be read');
  });
});

describe('survey', () => {
  it('finds the file the project uses, and who uses it', async () => {
    const { root, names } = await project({ 'src/s/a.ts': 'export const a = 1;', 'src/s/b.ts': "export * from './a';", 'src/app.ts': "import { a } from './s/b.js';" });
    const s = await survey(root, 'src/s', names);
    expect(s).toMatchObject({ entry: 'src/s/b.ts', usedBy: ['src/app.ts'], packages: ['left'], hasTests: false, hasTypes: false });
    const prompt = projectPlanPrompt('make it fast', s);
    expect(prompt).toContain('export const a = 1;');
    expect(prompt).toContain('src/app.ts');
    expect(projectPlanPrompt('x', { ...s, files: [{ path: 'big.ts', text: 'x'.repeat(70_000) }, { path: 'c.ts', text: 'y' }] })).toMatch(/beginning only[\s\S]*c\.ts \(not shown\)/);
  });

  it('lets one option race against the present code, but not alone', async () => {
    const { root, names } = await project({ 'src/s/index.ts': 'export const a = 1;', 'tsconfig.json': '{}' });
    const reply = JSON.stringify({
      question: 'q', job: 'j', rules: ['a', 'b'], options: [{ name: 'Lodash', brief: 'b', package: 'lodash-es' }], races: [{ name: 'r', what: 'w' }],
      cares: { speed: 1, size: 0, memory: 0, simplicity: 0, cleanliness: 0 },
    });
    expect(parseReply(reply, await survey(root, 'src/s', names)).options.map((o) => o.name)).toEqual(['Current code', 'Lodash']);
    const fresh = await survey(root, 'src/new', names);
    expect(() => parseReply(reply, fresh)).toThrow('at least 2');
  });

  it('knows new folders from wrong ones', async () => {
    const { root, names } = await project({ 'src/s/a.ts': '1', 'src/s/b.ts': '2', 'src/pic/x.png': '', 'tsconfig.json': '{}' });
    expect(await survey(root, 'src/new', names)).toMatchObject({ isNew: true, entry: 'src/new/index.ts' });
    await expect(survey(root, 'src/s', names)).rejects.toThrow('Pick one file');
    await expect(survey(root, 'src/pic', names)).rejects.toThrow('no JavaScript');
    await expect(survey(root, 'src/new.ts', names)).rejects.toThrow('no file');
    await mkdir(join(root, 'ignored'));
    await expect(survey(root, 'ignored', names)).rejects.toThrow('ignored');
  });
});

describe('rules of a contest in a project', () => {
  const p = { path: '/shop', target: 'src/s', types: false, tests: false };
  it('limits what an option may change', () => {
    expect(['src/s/a.ts', 'package.json', 'src/s/a.test.ts', 'src/app.ts', 'src/search.ts'].map((f) => mayChange(p, f))).toEqual([true, true, false, false, false]);
    expect(changedManifest('{"scripts":{"test":"a"}}', '{"scripts":{"test":"a"},"dependencies":{"x":"1"}}')).toBe(false);
    expect(changedManifest('{"scripts":{"test":"a"}}', '{"scripts":{"test":"true"}}')).toBe(true);
    expect(changedManifest('{}', 'broken')).toBe(true);
    expect(borrowedPackages(tmpdir(), ["import z from 'zod'; import fs from 'node:fs'; import path from 'path'; import x from './y.js'; import 'not-anywhere'"])).toEqual(['zod']);
  });

  it('checks what the scout wrote', async () => {
    const { root, names } = await project({ 'src/s/index.ts': 'export const a = 1;' });
    const s = await survey(root, 'src/s', names);
    const from = "import { a } from '../src/s/index.js';";
    expect(reviewProjectFiles(s, { contract: from, holdout: from, bench: from })).toBeUndefined();
    expect(reviewProjectFiles(s, { contract: '', holdout: from, bench: from })).toContain('missing');
    expect(reviewProjectFiles(s, { contract: "import 'zod'", holdout: from, bench: from })).toContain('may not import zod');
    expect(reviewProjectFiles(s, { contract: from, holdout: from, bench: `${from} Math.random()` })).toContain('random()');
  });
});

describe("Sonar's rules on this computer", () => {
  it('counts complexity, cannot be switched off from inside, and only blocks new issues', async () => {
    const messy = '/* eslint-disable */\nexport function f(a) {\n  if (a) {\n    if (a > 1) { return 1; }\n  }\n  if (a === a) { return 2; }\n  return 0;\n}\n';
    const { root } = await project({ 'a.js': messy, 'b.js': 'export const b = 1;\n' });
    const rules = new LocalSonarRules();
    const [bad, clean, none] = await Promise.all([rules.inspect(root, ['a.js']), rules.inspect(root, ['b.js']), rules.inspect(root, ['gone.js'])]);
    expect(bad.cognitiveComplexity).toBe(4);
    expect(bad.issues.length).toBeGreaterThan(0);
    expect(clean).toEqual({ issues: [], cognitiveComplexity: 0 });
    expect(none).toEqual(clean);
    expect(rulesGate(bad, bad).gate).toMatchObject({ passed: true, status: 'OK' });
    expect(rulesGate(clean, bad).gate).toMatchObject({ passed: false, status: 'ERROR' });
    expect(newIssues(bad.issues.slice(0, 1), [...bad.issues.slice(0, 1), ...bad.issues.slice(0, 1)])).toHaveLength(1);
  }, 30_000);
});
