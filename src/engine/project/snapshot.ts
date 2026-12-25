import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import type { ExecFn } from '../../adapters/process.js';

/** Never copied: too big, or likely to hold a secret. */
export const LEFT_OUT = ['node_modules', '.env', '.env.*', '.npmrc', '*.pem', '*.key', '*.p12', '*.pfx', 'id_rsa*', 'id_ed25519*'] as const;

const EXCLUDE = `${LEFT_OUT.join('\n')}\n`;

export interface Snapshot {
  /** Bare repository that plays the part of the remote. */
  origin: string;
  /** Clone of it; worktrees hang off this one. */
  repo: string;
  files: string[];
}

export function snapshotPaths(workdir: string, path: string): Pick<Snapshot, 'origin' | 'repo'> {
  const full = resolve(path);
  const key = createHash('sha256').update(process.platform === 'win32' ? full.toLowerCase() : full).digest('hex').slice(0, 8);
  const name = `${basename(full).replace(/[^\w.-]+/g, '-') || 'project'}-${key}`;
  return { origin: join(workdir, 'projects', `${name}.git`), repo: join(workdir, name) };
}

/**
 * Photographs a project folder into a git repository of the arena's own. The project is only read: its files, and its
 * own git history if it has one, stay as they are.
 */
export async function snapshot(exec: ExecFn, workdir: string, path: string): Promise<Snapshot> {
  const { origin, repo } = snapshotPaths(workdir, path);
  const git = async (cwd: string, args: string[]): Promise<string> => {
    const res = await exec('git', args, { cwd, timeoutMs: 600_000 });
    if (res.code !== 0) throw new Error(`The project could not be copied: ${res.stderr.trim().slice(-400)}`);
    return res.stdout;
  };
  // files keep their exact bytes, so that applying a result never rewrites line endings
  const exact = ['-c', 'core.autocrlf=false', '-c', 'core.longpaths=true', '-c', 'core.safecrlf=false'];
  await mkdir(join(workdir, 'projects'), { recursive: true });
  if (!existsSync(origin)) await git(workdir, ['init', '--quiet', '--bare', '-b', 'main', origin]);
  await writeFile(join(origin, 'info', 'exclude'), EXCLUDE, 'utf8');
  const inProject = [...exact, `--git-dir=${origin}`, `--work-tree=${resolve(path)}`];
  // the pathspecs also hold when the project's own .gitignore lets one of these through
  await git(resolve(path), [...inProject, 'add', '-A', '--', '.', ...LEFT_OUT.map((p) => `:(exclude,glob)**/${p}`)]);
  const author = ['-c', 'user.name=spike-arena', '-c', 'user.email=spike-arena@users.noreply.github.com'];
  await git(resolve(path), [...inProject, ...author, 'commit', '--quiet', '--no-verify', '--allow-empty', '-m', 'snapshot']);
  if (existsSync(repo)) await git(repo, ['fetch', '--quiet', '--prune', 'origin']);
  else await git(workdir, ['clone', '--quiet', '-c', 'core.autocrlf=false', '-c', 'core.longpaths=true', origin, repo]);
  await writeFile(join(repo, '.git', 'info', 'exclude'), EXCLUDE, 'utf8');
  const files = (await git(repo, ['ls-tree', '-r', '-z', '--name-only', 'origin/main'])).split('\0').filter(Boolean);
  return { origin, repo, files };
}
