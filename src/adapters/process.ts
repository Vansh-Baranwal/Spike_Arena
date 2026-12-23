import { spawn, execFile } from 'node:child_process';
import { join } from 'node:path';

/** Result of running a command to completion. */
export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

export interface ExecOptions {
  cwd: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  /** Text written to the child's stdin, then stdin is closed. */
  input?: string;
}

/** Runs a command and resolves when it exits. Never rejects for a non-zero exit code. */
export type ExecFn = (cmd: string, args: readonly string[], opts: ExecOptions) => Promise<ExecResult>;

const MAX_CAPTURE = 4 * 1024 * 1024;

const active = new Set<number>();

/** Pids of children started by realExec that have not exited yet (persisted so a restart can clean up). */
export function activeChildPids(): number[] {
  return [...active];
}

/** Keeps the last `max` characters of a growing buffer so a chatty child cannot exhaust memory. */
export function appendCapped(buffer: string, chunk: string, max = MAX_CAPTURE): string {
  const next = buffer + chunk;
  return next.length > max ? next.slice(next.length - max) : next;
}

/** Kills a process and all of its children. */
export function killTree(pid: number, platform: NodeJS.Platform = process.platform): void {
  if (platform === 'win32') {
    // absolute path, so a writable directory on PATH cannot substitute another taskkill
    const taskkill = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
    execFile(taskkill, ['/PID', String(pid), '/T', '/F'], () => undefined);
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // already gone
    }
  }
}

/**
 * The real ExecFn. On Windows commands such as `npm` and `npx` are .cmd shims, so they run through the
 * shell; arguments are quoted by us, never taken from untrusted text.
 */
export const realExec: ExecFn = (cmd, args, opts) =>
  new Promise((resolve) => {
    const started = Date.now();
    // Only npm/npx are .cmd shims on Windows and need cmd.exe. Real programs (git, gh, tirion, node) are
    // spawned directly so Node quotes their arguments correctly (cmd.exe quoting breaks text with quotes).
    const useShell = needsShell(cmd);
    const child = spawn(useShell ? quoteForCmd(cmd) : cmd, useShell ? args.map(quoteForCmd) : [...args], {
      cwd: opts.cwd,
      env: opts.env ?? process.env,
      shell: useShell,
      detached: process.platform !== 'win32',
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    if (child.pid !== undefined) active.add(child.pid);
    child.stdout?.setEncoding('utf8').on('data', (d: string) => (stdout = appendCapped(stdout, d)));
    child.stderr?.setEncoding('utf8').on('data', (d: string) => (stderr = appendCapped(stderr, d)));
    if (opts.input !== undefined) child.stdin?.end(opts.input);
    else child.stdin?.end();
    const timer =
      opts.timeoutMs === undefined
        ? undefined
        : setTimeout(() => {
            timedOut = true;
            if (child.pid !== undefined) killTree(child.pid);
          }, opts.timeoutMs);
    const finish = (code: number): void => {
      if (timer) clearTimeout(timer);
      if (child.pid !== undefined) active.delete(child.pid);
      resolve({ code, stdout, stderr, timedOut, durationMs: Date.now() - started });
    };
    child.on('error', (err) => {
      stderr = appendCapped(stderr, String(err.message));
      finish(127);
    });
    child.on('close', (code) => finish(code ?? (timedOut ? 143 : 1)));
  });

/** True for commands that only exist as .cmd shims on Windows (they cannot be spawned without a shell). */
export function needsShell(cmd: string, platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'win32' && /^(npm|npx)(\.cmd)?$/i.test(cmd);
}

/** Quotes one argument for cmd.exe. */
export function quoteForCmd(arg: string): string {
  if (arg === '') return '""';
  // cmd.exe ends a command at a newline, so multi-line text (e.g. a PR body) is folded to one line
  const flat = arg.replace(/\r?\n/g, ' ');
  if (!/[\s"&|<>^%()]/.test(flat)) return flat;
  return `"${flat.replace(/"/g, '""')}"`;
}

/** Minimal fetch signature the adapters depend on (a subset of the global fetch). */
export type FetchFn = (url: string, init?: { method?: string; headers?: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export const realFetch: FetchFn = (url, init) => fetch(url, init);

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
