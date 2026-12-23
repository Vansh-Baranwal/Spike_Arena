import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readJson, writeJsonAtomic } from '../../src/engine/store/atomic.js';
import { acquireLock, LockHeldError, pidIsAlive } from '../../src/engine/store/lock.js';
import { latestUnfinishedRun, RunStore, type RunRecord } from '../../src/engine/store/run-store.js';

const tmp = () => mkdtemp(join(tmpdir(), 'arena-store-'));

describe('atomic JSON', () => {
  it('writes and reads back, and returns undefined for a missing file', async () => {
    const dir = await tmp();
    await writeJsonAtomic(join(dir, 'a', 'x.json'), { n: 1 });
    expect(await readJson(join(dir, 'a', 'x.json'))).toEqual({ n: 1 });
    expect(await readJson(join(dir, 'missing.json'))).toBeUndefined();
  });

  it('never leaves a half-written file: the old content survives a failed write', async () => {
    const dir = await tmp();
    const path = join(dir, 'state.json');
    await writeJsonAtomic(path, { step: 1 });
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    await expect(writeJsonAtomic(path, circular)).rejects.toThrow();
    expect(await readJson(path)).toEqual({ step: 1 });
  });

  it('rethrows errors other than a missing file', async () => {
    const dir = await tmp();
    await writeFile(join(dir, 'bad.json'), '{nope');
    await expect(readJson(join(dir, 'bad.json'))).rejects.toThrow();
  });
});

describe('lock', () => {
  const at = (iso: string) => () => new Date(iso);

  it('refuses a live, fresh lock', async () => {
    const dir = await tmp();
    await acquireLock(dir, { pid: 111, now: at('2026-12-23T10:00:00Z') });
    await expect(acquireLock(dir, { pid: 222, now: at('2026-12-23T10:00:30Z'), isAlive: () => true })).rejects.toThrow(LockHeldError);
  });

  it('takes over the lock of a dead process or a stale heartbeat', async () => {
    const dir = await tmp();
    await acquireLock(dir, { pid: 111, now: at('2026-12-23T10:00:00Z') });
    const dead = await acquireLock(dir, { pid: 222, now: at('2026-12-23T10:00:10Z'), isAlive: () => false });
    expect(dead.tookOverFrom).toBe(111);
    const stale = await acquireLock(dir, { pid: 333, now: at('2026-12-23T11:00:00Z'), isAlive: () => true });
    expect(stale.tookOverFrom).toBe(222);
    await stale.heartbeat();
    await stale.release();
    const fresh = await acquireLock(dir, { pid: 444 });
    expect(fresh.tookOverFrom).toBeUndefined();
  });

  it('knows this process is alive', () => {
    expect(pidIsAlive(process.pid)).toBe(true);
    expect(pidIsAlive(2 ** 22 + 12345)).toBe(false);
  });
});

describe('RunStore', () => {
  const run = (id: string, createdAt: string, status: RunRecord['status'] = 'RUNNING', mode: RunRecord['mode'] = 'night'): RunRecord => ({
    runId: id,
    mode,
    createdAt,
    decisionFiles: [],
    status,
    restarts: 0,
    options: { quick: false },
  });

  it('saves runs and decisions atomically', async () => {
    const store = new RunStore(await tmp(), 'r1');
    await store.saveRun(run('r1', '2026'));
    expect((await store.loadRun())?.runId).toBe('r1');
    expect(await store.loadDecision('x')).toBeUndefined();
    await store.saveDecision({ decisionId: 'x', file: 'f', state: 'QUEUED', startedAt: 'now', contenders: {} });
    expect((await store.loadDecision('x'))?.state).toBe('QUEUED');
  });

  it('appends each benchmark batch exactly once and ignores a torn last line', async () => {
    const store = new RunStore(await tmp(), 'r1');
    const batch = { scenario: 's', batch: 0, samplesMs: [1], heapUsedMb: 1, opsPerRun: 1 };
    expect(await store.readSamples('d', 'c')).toEqual([]);
    expect(await store.appendSamples('d', 'c', batch)).toBe(true);
    expect(await store.appendSamples('d', 'c', batch)).toBe(false);
    expect(await store.appendSamples('d', 'c', { ...batch, batch: 1 })).toBe(true);
    const file = join(store.dir, 'samples-d-c.ndjson');
    await writeFile(file, `${await readFile(file, 'utf8')}{"scenario":"s","bat`);
    expect((await store.readSamples('d', 'c')).map((b) => b.batch)).toEqual([0, 1]);
  });

  it('finds the newest unfinished run, optionally by mode', async () => {
    const root = await tmp();
    expect(await latestUnfinishedRun(join(root, 'none'))).toBeUndefined();
    await new RunStore(root, 'a').saveRun(run('a', '2026-12-22'));
    await new RunStore(root, 'b').saveRun(run('b', '2026-12-23'));
    await new RunStore(root, 'c').saveRun(run('c', '2026-12-24', 'DONE'));
    await new RunStore(root, 'd').saveRun(run('d', '2026-12-25', 'RUNNING', 'day'));
    expect((await latestUnfinishedRun(root))?.runId).toBe('d');
    expect((await latestUnfinishedRun(root, 'night'))?.runId).toBe('b');
  });
});
