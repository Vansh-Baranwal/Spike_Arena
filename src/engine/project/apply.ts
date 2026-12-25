import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { ExecFn } from '../../adapters/process.js';
import type { Decision } from '../../core/schema/decision.js';
import type { ContenderRecord } from '../store/run-store.js';
import { COURSE } from './tools.js';

/** One file an option changed. Undefined means the file is not there. */
export interface Change {
  path: string;
  before?: string;
  after?: string;
}

export class ApplyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApplyError';
  }
}

export interface Applied {
  files: string[];
  /** Where the earlier versions were saved. */
  backup: string;
  /** package.json changed, so the packages have to be installed. */
  install: boolean;
}

/** The course is one commit on top of the photographed project; for something new that commit also holds a starter file. */
export const projectAsItWas = (d: Decision): string => `origin/${d.target.base_ref}^`;

async function git(exec: ExecFn, cwd: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string> {
  const res = await exec('git', args, { cwd, timeoutMs: 300_000, ...(env ? { env } : {}) });
  if (res.code !== 0) throw new ApplyError(`git ${args[0]} failed: ${res.stderr.trim().slice(0, 300)}`);
  return res.stdout;
}

/** What the option changed, from the copy it was built in. */
export async function changesOf(exec: ExecFn, decision: Decision, c: ContenderRecord): Promise<Change[]> {
  if (!c.commitSha || !existsSync(c.worktree)) throw new ApplyError('The copy this option was built in is gone.');
  const list = (await git(exec, c.worktree, ['diff', '--name-status', '--no-renames', '-z', projectAsItWas(decision), c.commitSha, '--', '.', `:(exclude)${COURSE}`])).split('\0');
  const out: Change[] = [];
  for (let i = 0; i + 1 < list.length; i += 2) {
    const [status, path] = [list[i] ?? '', list[i + 1] ?? ''];
    const show = (ref: string): Promise<string> => git(exec, c.worktree, ['show', `${ref}:${path}`]);
    out.push({ path, ...(status === 'A' ? {} : { before: await show(projectAsItWas(decision)) }), ...(status === 'D' ? {} : { after: await show(c.commitSha) }) });
  }
  return out;
}

const read = (file: string): Promise<string | undefined> => readFile(file, 'utf8').catch(() => undefined);

/** Writes the changes into the project, but only when none of these files was edited since the contest began. */
export async function applyChanges(project: string, changes: readonly Change[], backupDir: string): Promise<Applied> {
  if (changes.length === 0) throw new ApplyError('This option changes nothing.');
  const now = await Promise.all(changes.map((c) => read(join(project, c.path))));
  const moved = changes.filter((c, i) => now[i] !== c.before);
  if (moved.length > 0) throw new ApplyError(`You changed ${moved.map((c) => c.path).join(', ')} after the contest began, so nothing was applied. Save the result to another folder and compare.`);
  // every old version is safe before the first file is written
  for (const c of changes) {
    if (c.before === undefined) continue;
    const saved = join(backupDir, c.path);
    await mkdir(dirname(saved), { recursive: true });
    await writeFile(saved, c.before, 'utf8');
  }
  for (const c of changes) {
    const file = join(project, c.path);
    if (c.after === undefined) await rm(file, { force: true });
    else {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, c.after, 'utf8');
    }
  }
  return { files: changes.map((c) => c.path), backup: backupDir, install: changes.some((c) => c.path === 'package.json') };
}

/** Writes the whole project as this option left it into an empty folder. */
export async function saveTo(exec: ExecFn, c: ContenderRecord, folder: string): Promise<void> {
  if (!isAbsolute(folder)) throw new ApplyError('Give the full address of the folder.');
  if (!c.commitSha || !existsSync(c.worktree)) throw new ApplyError('The copy this option was built in is gone.');
  const to = resolve(folder);
  if ((await readdir(to).catch(() => [])).length > 0) throw new ApplyError(`${to} is not empty. Choose a new folder.`);
  await mkdir(to, { recursive: true });
  const index = join(to, '.arena-index');
  try {
    // an index of its own: the copy's git state is not touched
    await git(exec, c.worktree, [`--work-tree=${to}`, 'read-tree', c.commitSha], { ...process.env, GIT_INDEX_FILE: index });
    await git(exec, c.worktree, [`--work-tree=${to}`, 'checkout-index', '--all', '--force', `--prefix=${to.replace(/\\/g, '/')}/`], { ...process.env, GIT_INDEX_FILE: index });
  } finally {
    await rm(index, { force: true });
  }
  await rm(join(to, COURSE), { recursive: true, force: true });
}
