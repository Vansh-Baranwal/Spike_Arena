import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { builtinModules } from 'node:module';
import { join } from 'node:path';
import type { Decision } from '../../core/schema/decision.js';
import type { CheckSpec } from '../checks.js';
import { isCode, isInside, isTest } from './survey.js';
import { ARENA_MODULES, COURSE_FILES, vitestCheck } from './tools.js';

type Project = NonNullable<Decision['target']['project']>;

export const INSTALL: CheckSpec = { name: 'install', cmd: 'npm', args: ['install', '--no-audit', '--no-fund'], timeoutMs: 600_000 };
export const OWN_TESTS: CheckSpec = { name: 'project', cmd: 'npm', args: ['test'], timeoutMs: 600_000 };
export const typecheckOf = (root: string): CheckSpec => ({
  name: 'typecheck',
  cmd: 'npx',
  args: ['--no-install', 'tsc', '--noEmit', ...(existsSync(join(root, 'tsconfig.app.json')) ? ['-p', 'tsconfig.app.json'] : [])],
  timeoutMs: 300_000,
});

/** What an option may change: its part of the project and the dependencies. The project's own tests stay as they are. */
export const mayChange = (project: Project, file: string): boolean =>
  (isInside(file, project.target) && !isTest(file)) || file === 'package.json' || file === 'package-lock.json';

export const CONTRACT = vitestCheck('contract');
export const HOLDOUT = vitestCheck('holdout');
export const REFEREE_FILES = Object.values(COURSE_FILES);

/** Tools that act on their own accord in a copy are told not to: no git hooks, no watch mode. */
export const quietEnv = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({ ...env, CI: 'true', HUSKY: '0' });

const importsIn = (source: string): string[] =>
  [...source.matchAll(/(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"]([^'"./][^'"]*)['"]/g)].map((m) => m[1] ?? '');

const packageOf = (specifier: string): string => specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');

/**
 * Packages an option uses that only the arena has installed. Its copies live below the arena's own folder, so Node would
 * find them here, and then not on the person's computer.
 */
export function borrowedPackages(worktree: string, sources: readonly string[]): string[] {
  const names = new Set(sources.flatMap(importsIn).map(packageOf));
  return [...names].filter((n) => !n.startsWith('node:') && !builtinModules.includes(n) && !existsSync(join(worktree, 'node_modules', n)) && existsSync(join(ARENA_MODULES, n)));
}

export async function sourcesOf(worktree: string, files: readonly string[]): Promise<string[]> {
  return Promise.all(files.filter(isCode).map((f) => readFile(join(worktree, f), 'utf8').catch(() => '')));
}

const DEPENDENCIES = new Set(['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'overrides', 'allowScripts']);

/** True when package.json differs in more than its dependencies, for example in the test script. */
export function changedManifest(before: string, after: string): boolean {
  const rest = (text: string): string => {
    const all = JSON.parse(text.replace(/^\uFEFF/, '') || '{}') as Record<string, unknown>;
    return JSON.stringify(Object.entries(all).filter(([k]) => !DEPENDENCIES.has(k)).sort(([a], [b]) => a.localeCompare(b)));
  };
  try {
    return rest(before) !== rest(after);
  } catch {
    return true;
  }
}
