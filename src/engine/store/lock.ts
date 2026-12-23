import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { readJson, writeJsonAtomic } from './atomic.js';

export interface LockInfo {
  pid: number;
  startedAt: string;
  heartbeatAt: string;
}

export class LockHeldError extends Error {
  constructor(readonly holder: LockInfo) {
    super(`another arena process (pid ${holder.pid}) holds the lock since ${holder.startedAt}`);
    this.name = 'LockHeldError';
  }
}

export interface LockOptions {
  pid?: number;
  now?: () => Date;
  isAlive?: (pid: number) => boolean;
  staleMs?: number;
}

export interface LockHandle {
  /** The pid of a crashed process whose stale lock was taken over, if any. */
  tookOverFrom?: number;
  heartbeat(): Promise<void>;
  release(): Promise<void>;
}

export function pidIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Takes the run lock. A lock whose process is dead or whose heartbeat is stale is taken over. */
export async function acquireLock(dir: string, opts: LockOptions = {}): Promise<LockHandle> {
  const path = join(dir, 'arena.lock');
  const pid = opts.pid ?? process.pid;
  const now = opts.now ?? (() => new Date());
  const isAlive = opts.isAlive ?? pidIsAlive;
  const staleMs = opts.staleMs ?? 120_000;

  const existing = await readJson<LockInfo>(path);
  let tookOverFrom: number | undefined;
  if (existing && existing.pid !== pid) {
    const fresh = now().getTime() - new Date(existing.heartbeatAt).getTime() < staleMs;
    if (isAlive(existing.pid) && fresh) throw new LockHeldError(existing);
    tookOverFrom = existing.pid;
  }
  const startedAt = now().toISOString();
  const write = (): Promise<void> => writeJsonAtomic(path, { pid, startedAt, heartbeatAt: now().toISOString() });
  await write();
  const handle: LockHandle = {
    heartbeat: write,
    release: () => rm(path, { force: true }),
  };
  if (tookOverFrom !== undefined) handle.tookOverFrom = tookOverFrom;
  return handle;
}
