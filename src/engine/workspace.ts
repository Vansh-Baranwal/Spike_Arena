import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { ExecFn } from '../adapters/process.js';
import { runCheck } from './checks.js';
import type { Seam } from './prompt.js';
import type { CheckResult } from './store/run-store.js';

/**
 * The file every contender starts from. The target's own implementation is removed first: it already
 * passes the tests, so an agent asked for a similar option would (correctly) see nothing to do.
 */
export function blankImpl(seam: Seam): string {
  return [
    '// Not implemented yet. Write your option here.',
    `// Export everything that ${seam.interfaceFile} re-exports from this file.`,
    'export {};',
    '',
  ].join('\n');
}

export async function writeBlankImpl(worktree: string, seam: Seam): Promise<void> {
  const file = join(worktree, seam.implFile);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, blankImpl(seam), 'utf8');
}

/** Installs the target's dependencies plus the option's own packages, before the coding agent starts. */
export function installDependencies(exec: ExecFn, worktree: string, packages: readonly string[], env: NodeJS.ProcessEnv): Promise<CheckResult> {
  const args = ['install', '--no-audit', '--no-fund'];
  if (packages.length > 0) args.push('--save-exact', ...packages);
  return runCheck(exec, worktree, { name: 'dependencies', cmd: 'npm', args, timeoutMs: 600_000 }, env);
}

const packageName = (spec: string): string => spec.replace(/(.)@.*$/, '$1');

/** True when the code imports at least one of the option's packages (type-only packages do not count). */
export function usesPackages(source: string, packages: readonly string[]): boolean {
  const names = packages.map(packageName).filter((n) => !n.startsWith('@types/'));
  if (names.length === 0) return true;
  const imported = [...source.matchAll(/(?:\bfrom|\bimport|\brequire)\s*\(?\s*['"]([^'"]+)['"]/g)].map((m) => m[1] ?? '');
  return imported.some((i) => names.some((n) => i === n || i.startsWith(`${n}/`)));
}
