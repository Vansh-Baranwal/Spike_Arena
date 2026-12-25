import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { ExecFn, ExecResult } from '../process.js';

export class GitError extends Error {
  constructor(
    readonly command: string,
    readonly result: Pick<ExecResult, 'code' | 'stderr'>,
  ) {
    super(`${command} failed (exit ${result.code}): ${result.stderr.trim().slice(0, 500)}`);
    this.name = 'GitError';
  }
}

export interface PullRequestSpec {
  branch: string;
  base: string;
  title: string;
  body: string;
}

/** Everything the pipeline needs from git and GitHub. */
export interface Workspace {
  ensureClone(url: string, dir: string): Promise<void>;
  fetch(dir: string): Promise<void>;
  createWorktree(repoDir: string, baseRef: string, branch: string, path: string): Promise<void>;
  isDirty(path: string): Promise<boolean>;
  resetWorktree(path: string, baseRef: string): Promise<void>;
  restorePaths(path: string, ref: string, paths: readonly string[]): Promise<void>;
  showFile(repoDir: string, ref: string, file: string): Promise<string>;
  listFiles(repoDir: string, ref: string, dir: string): Promise<string[]>;
  /** Files on disk right now, without the ignored ones. */
  listWorking(path: string, dir: string): Promise<string[]>;
  /** Every file that differs from the ref, new and deleted ones included. */
  changedFiles(path: string, ref: string): Promise<string[]>;
  /** Puts these files back to how the ref has them; files the ref does not have are removed. */
  undoFiles(path: string, ref: string, files: readonly string[]): Promise<void>;
  /** The difference between a commit and the last one, as a patch. Pathspecs narrow it down. */
  patch(path: string, from: string, paths: readonly string[]): Promise<string>;
  commitAll(path: string, message: string): Promise<string>;
  headSha(path: string): Promise<string>;
  push(path: string, branch: string): Promise<void>;
  openPullRequest(path: string, spec: PullRequestSpec): Promise<string>;
}

/** Git + GitHub CLI implementation. All commands go through the injected ExecFn. */
export class GitWorktrees implements Workspace {
  constructor(
    private readonly exec: ExecFn,
    private readonly gh = 'gh',
  ) {}

  private async run(cwd: string, args: readonly string[], bin = 'git'): Promise<string> {
    const res = await this.exec(bin, args, { cwd, timeoutMs: 300_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
    if (res.code !== 0) throw new GitError(`${bin} ${args.join(' ')}`, res);
    return res.stdout;
  }

  async ensureClone(url: string, dir: string): Promise<void> {
    if (existsSync(dir)) return this.fetch(dir);
    await mkdir(dirname(dir), { recursive: true });
    await this.run(dirname(dir), ['clone', url, dir]);
  }

  async fetch(dir: string): Promise<void> {
    await this.run(dir, ['fetch', '--prune', 'origin']);
  }

  async createWorktree(repoDir: string, baseRef: string, branch: string, path: string): Promise<void> {
    if (existsSync(path)) return; // reuse: resume continues in the same worktree
    await mkdir(dirname(path), { recursive: true });
    await this.run(repoDir, ['worktree', 'prune']);
    const branches = await this.run(repoDir, ['branch', '--list', branch]);
    const args = branches.trim() ? ['worktree', 'add', path, branch] : ['worktree', 'add', '-b', branch, path, `origin/${baseRef}`];
    await this.run(repoDir, args);
  }

  async isDirty(path: string): Promise<boolean> {
    return (await this.run(path, ['status', '--porcelain'])).trim().length > 0;
  }

  /** Throws away uncommitted changes in ONE worktree; never touches other contenders. */
  async resetWorktree(path: string, baseRef: string): Promise<void> {
    await this.run(path, ['reset', '--hard', `origin/${baseRef}`]);
    await this.run(path, ['clean', '-fd']);
  }

  async restorePaths(path: string, ref: string, paths: readonly string[]): Promise<void> {
    if (paths.length > 0) await this.run(path, ['checkout', `origin/${ref}`, '--', ...paths]);
  }

  async showFile(repoDir: string, ref: string, file: string): Promise<string> {
    return this.run(repoDir, ['show', `origin/${ref}:${file}`]);
  }

  async listFiles(repoDir: string, ref: string, dir: string): Promise<string[]> {
    const out = await this.run(repoDir, ['ls-tree', '-r', '--name-only', `origin/${ref}`, '--', dir]);
    return out.split(/\r?\n/).filter(Boolean);
  }

  async listWorking(path: string, dir: string): Promise<string[]> {
    const out = await this.run(path, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', dir]);
    return [...new Set(out.split('\0').filter(Boolean))];
  }

  async changedFiles(path: string, ref: string): Promise<string[]> {
    await this.run(path, ['add', '-A']);
    return (await this.run(path, ['diff', '--cached', '--name-only', '--no-renames', '-z', `origin/${ref}`])).split('\0').filter(Boolean);
  }

  async undoFiles(path: string, ref: string, files: readonly string[]): Promise<void> {
    // in portions: a command line has a limited length
    for (let i = 0; i < files.length; i += 100) {
      await this.run(path, ['--literal-pathspecs', 'restore', `--source=origin/${ref}`, '--staged', '--worktree', '--', ...files.slice(i, i + 100)]);
    }
  }

  async patch(path: string, from: string, paths: readonly string[]): Promise<string> {
    return this.run(path, ['diff', '--no-color', '--no-ext-diff', from, 'HEAD', '--', ...paths]);
  }

  async commitAll(path: string, message: string): Promise<string> {
    await this.run(path, ['add', '-A']);
    if (await this.isDirty(path)) {
      await this.run(path, ['-c', 'user.name=spike-arena', '-c', 'user.email=spike-arena@users.noreply.github.com', 'commit', '--no-verify', '-m', message]);
    }
    return this.headSha(path);
  }

  async headSha(path: string): Promise<string> {
    return (await this.run(path, ['rev-parse', 'HEAD'])).trim();
  }

  async push(path: string, branch: string): Promise<void> {
    await this.run(path, ['push', '--force-with-lease', '-u', 'origin', branch]);
  }

  /** Opens a PR for review (never merged by the arena) or returns the open one for this branch. */
  async openPullRequest(path: string, spec: PullRequestSpec): Promise<string> {
    const existing = await this.run(path, ['pr', 'list', '--head', spec.branch, '--state', 'open', '--json', 'number'], this.gh);
    const parsed = JSON.parse(existing || '[]') as Array<{ number?: number }>;
    const found = parsed[0]?.number;
    if (found !== undefined) return String(found);
    const out = await this.run(
      path,
      ['pr', 'create', '--head', spec.branch, '--base', spec.base, '--title', spec.title, '--body', spec.body],
      this.gh,
    );
    const match = /\/pull\/(\d+)/.exec(out);
    if (!match?.[1]) throw new GitError('gh pr create', { code: 0, stderr: `could not read the PR number from: ${out}` });
    return match[1];
  }
}
