import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BenchError, BenchRunner, FakeBench, parseBenchOutput } from '../../src/adapters/bench/runner.js';
import { GitError, GitWorktrees } from '../../src/adapters/git/worktrees.js';
import { activeChildPids, appendCapped, needsShell, quoteForCmd, realExec } from '../../src/adapters/process.js';
import { fakeExec } from '../fixtures/fakes.js';

describe('GitWorktrees', () => {
  it('clones when the repo is missing and fetches when it exists', async () => {
    const exec = fakeExec();
    const git = new GitWorktrees(exec, 'gh');
    const dir = await mkdtemp(join(tmpdir(), 'arena-git-'));
    await git.ensureClone('https://x/repo.git', join(dir, 'repo'));
    expect(exec.calls[0]?.args).toEqual(['clone', 'https://x/repo.git', join(dir, 'repo')]);
    await git.ensureClone('https://x/repo.git', dir);
    expect(exec.calls[1]?.args).toEqual(['fetch', '--prune', 'origin']);
  });

  it('creates a new branch from origin/<base>, or reuses an existing branch', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'arena-wt-'));
    const fresh = fakeExec();
    await new GitWorktrees(fresh).createWorktree('/repo', 'main', 'arena/x', join(dir, 'new'));
    expect(fresh.calls.at(-1)?.args).toEqual(['worktree', 'add', '-b', 'arena/x', join(dir, 'new'), 'origin/main']);
    const existing = fakeExec((c) => (c.args[0] === 'branch' ? { stdout: '  arena/x\n' } : {}));
    await new GitWorktrees(existing).createWorktree('/repo', 'main', 'arena/x', join(dir, 'again'));
    expect(existing.calls.at(-1)?.args).toEqual(['worktree', 'add', join(dir, 'again'), 'arena/x']);
    const reuse = fakeExec();
    await new GitWorktrees(reuse).createWorktree('/repo', 'main', 'arena/x', dir);
    expect(reuse.calls).toHaveLength(0);
  });

  it('resets, restores, reads and lists inside one worktree', async () => {
    const exec = fakeExec((c) => (c.args[0] === 'ls-tree' ? { stdout: 'holdout/a.ts\nholdout/b.ts\n' } : c.args[0] === 'show' ? { stdout: 'content' } : {}));
    const git = new GitWorktrees(exec);
    await git.resetWorktree('/wt', 'main');
    expect(exec.calls.map((c) => c.args.join(' '))).toEqual(['reset --hard origin/main', 'clean -fd']);
    await git.restorePaths('/wt', 'main', ['holdout']);
    await git.restorePaths('/wt', 'main', []);
    expect(exec.calls.at(-1)?.args).toEqual(['checkout', 'origin/main', '--', 'holdout']);
    expect(await git.showFile('/repo', 'main', 'a.ts')).toBe('content');
    expect(await git.listFiles('/repo', 'main', 'holdout')).toEqual(['holdout/a.ts', 'holdout/b.ts']);
  });

  it('commits only when dirty and returns HEAD', async () => {
    const dirty = fakeExec((c) => (c.args[0] === 'status' ? { stdout: ' M impl.ts' } : c.args[0] === 'rev-parse' ? { stdout: 'sha1\n' } : {}));
    expect(await new GitWorktrees(dirty).commitAll('/wt', 'msg')).toBe('sha1');
    expect(dirty.calls.some((c) => c.args.includes('commit'))).toBe(true);
    const clean = fakeExec((c) => (c.args[0] === 'rev-parse' ? { stdout: 'sha0' } : {}));
    expect(await new GitWorktrees(clean).commitAll('/wt', 'msg')).toBe('sha0');
    expect(clean.calls.some((c) => c.args.includes('commit'))).toBe(false);
  });

  it('opens a PR or reuses the open one, and pushes with lease', async () => {
    const exec = fakeExec((c) => (c.args[1] === 'list' ? { stdout: '[]' } : c.args[1] === 'create' ? { stdout: 'https://github.com/x/y/pull/42\n' } : {}));
    const git = new GitWorktrees(exec, 'gh');
    expect(await git.openPullRequest('/wt', { branch: 'b', base: 'main', title: 't', body: 'b' })).toBe('42');
    await git.push('/wt', 'b');
    expect(exec.calls.at(-1)?.args).toEqual(['push', '--force-with-lease', '-u', 'origin', 'b']);
    const open = fakeExec(() => ({ stdout: '[{"number":5}]' }));
    expect(await new GitWorktrees(open, 'gh').openPullRequest('/wt', { branch: 'b', base: 'main', title: 't', body: 'b' })).toBe('5');
    const weird = fakeExec((c) => (c.args[1] === 'list' ? { stdout: '' } : { stdout: 'created' }));
    await expect(new GitWorktrees(weird, 'gh').openPullRequest('/wt', { branch: 'b', base: 'main', title: 't', body: 'b' })).rejects.toThrow(GitError);
  });

  it('surfaces failures with the command and stderr', async () => {
    const exec = fakeExec(() => ({ code: 128, stderr: 'fatal: not a git repository' }));
    await expect(new GitWorktrees(exec).isDirty('/nope')).rejects.toThrow('git status --porcelain failed (exit 128): fatal: not a git repository');
  });
});

describe('bench', () => {
  const line = JSON.stringify({ seam: 'cache', scenario: 'read_heavy', runs: 3, samplesMs: [0.1, 0.2, 0.3], heapUsedMb: 9, opsPerRun: 1000 });

  it('parses the last JSON line', () => {
    expect(parseBenchOutput(`warming up\n${line}\n`)).toEqual({ samplesMs: [0.1, 0.2, 0.3], heapUsedMb: 9, opsPerRun: 1000 });
  });

  it('rejects missing, broken or invalid output', () => {
    expect(() => parseBenchOutput('nothing')).toThrow(BenchError);
    expect(() => parseBenchOutput('{oops')).toThrow('not JSON');
    expect(() => parseBenchOutput('{"samplesMs":[]}')).toThrow('invalid');
  });

  it('runs one batch with the exact command line and a scrubbed env', async () => {
    const exec = fakeExec(() => ({ stdout: line }));
    const env = { PATH: '/bin' };
    const res = await new BenchRunner(exec, 1000, env).runBatch({ worktree: '/wt', seam: 'cache', scenario: 'read_heavy', runs: 50, warmup: 20, seed: 3 });
    expect(res.opsPerRun).toBe(1000);
    expect(exec.calls[0]?.args).toEqual(['--expose-gc', '--import', 'tsx', 'bench/run.ts', '--seam', 'cache', '--scenario', 'read_heavy', '--runs', '50', '--warmup', '20', '--seed', '3']);
    expect(exec.calls[0]?.opts.env).toBe(env);
  });

  it('reports timeouts and crashes', async () => {
    const req = { worktree: '/wt', seam: 's', scenario: 'x', runs: 1, warmup: 0, seed: 1 };
    await expect(new BenchRunner(fakeExec(() => ({ timedOut: true })), 5, {}).runBatch(req)).rejects.toThrow('timed out');
    await expect(new BenchRunner(fakeExec(() => ({ code: 2, stderr: 'unknown scenario' })), 5, {}).runBatch(req)).rejects.toThrow('exited 2: unknown scenario');
  });

  it('FakeBench counts calls', async () => {
    const fake = new FakeBench(() => ({ samplesMs: [1], heapUsedMb: 1, opsPerRun: 1 }));
    await fake.runBatch({ worktree: '/wt', seam: 's', scenario: 'x', runs: 1, warmup: 0, seed: 1 });
    expect(fake.callCount).toBe(1);
  });
});

describe('process', () => {
  it('caps captured output to the newest characters', () => {
    expect(appendCapped('abc', 'def', 4)).toBe('cdef');
    expect(appendCapped('a', 'b')).toBe('ab');
  });

  it('quotes arguments for cmd.exe only when needed', () => {
    expect(quoteForCmd('plain')).toBe('plain');
    expect(quoteForCmd('')).toBe('""');
    expect(quoteForCmd('has space')).toBe('"has space"');
    expect(quoteForCmd('say "hi"')).toBe('"say ""hi"""');
    expect(quoteForCmd('line one\n\nline two')).toBe('"line one  line two"');
    expect(quoteForCmd('a\r\nb')).toBe('"a b"');
  });

  it('uses a shell only for npm/npx on Windows', () => {
    expect(needsShell('npx', 'win32')).toBe(true);
    expect(needsShell('npm.cmd', 'win32')).toBe(true);
    expect(needsShell('gh', 'win32')).toBe(false);
    expect(needsShell('npx', 'linux')).toBe(false);
  });

  it('passes arguments with quotes and newlines through unchanged to real programs', async () => {
    const text = 'Spike Arena contender for "Which approach?"\n\nBuilt by Tirion.';
    const res = await realExec('node', ['-e', 'process.stdout.write(process.argv[1])', text], { cwd: process.cwd() });
    expect(res.stdout).toBe(text);
  });

  it('runs a real child, captures output and exit code, and enforces timeouts', async () => {
    const ok = await realExec('node', ['-e', 'process.stdout.write("out");process.stderr.write("err");process.exit(3)'], { cwd: process.cwd() });
    expect(ok).toMatchObject({ code: 3, stdout: 'out', stderr: 'err', timedOut: false });
    const echo = await realExec('node', ['-e', 'process.stdin.pipe(process.stdout)'], { cwd: process.cwd(), input: 'piped' });
    expect(echo.stdout).toBe('piped');
    const slow = await realExec('node', ['-e', 'setTimeout(()=>{},20000)'], { cwd: process.cwd(), timeoutMs: 300 });
    expect(slow.timedOut).toBe(true);
    expect(activeChildPids()).toEqual([]);
  }, 20_000);
});
