import { mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { configFromEnv, regenerateReport, runQueue } from '../../src/runners/arena.js';
import { main } from '../../src/runners/cli/main.js';
import { doctor } from '../../src/runners/cli/doctor.js';
import { RunStore } from '../../src/engine/store/run-store.js';
import { fakeExec, fakeFetch } from '../fixtures/fakes.js';

const DECISION = `
id: tiny
question: "Which tiny option?"
target:
  repo: https://github.com/x/target.git
  base_ref: main
  interface: src/tiny/index.ts
  contract_tests: tests/tiny/contract.test.ts
contenders:
  - id: one
    brief: "Option one."
benchmark:
  scenarios: [s1]
  warmup_runs: 1
  min_runs: 20
  max_runs: 20
  target_ci_width_pct: 5
  interleave: true
criteria:
  - { metric: p95_latency_ms, weight: 100, direction: lower }
budgets:
  tirion_max_attempts: 1
  tirion_max_turns: 5
  build_timeout_min: 1
decision_rule:
  min_score_margin: 8
`;

/** Answers git, gh, tirion and npm the way the real tools would, without touching anything. */
const exec = () =>
  fakeExec((c) => {
    if (c.args[0] === 'ls-tree') return { stdout: c.args.at(-1) === 'holdout' ? 'holdout/tiny.holdout.test.ts\n' : `${String(c.args.at(-1))}/x.ts\n` };
    if (c.args[0] === 'show') return { stdout: 'frozen content\n' };
    if (c.args[0] === 'rev-parse') return { stdout: 'abc123\n' };
    if (c.args.includes('--format')) {
      mkdirSync(join(c.opts.cwd, 'src/tiny'), { recursive: true });
      writeFileSync(join(c.opts.cwd, 'src/tiny/impl.ts'), 'export const tiny = 1;\n');
    }
    if (c.args.includes('--format')) return { stdout: '{"outcome":{"status":"completed"},"final_text":"done"}' };
    return {};
  });

async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'arena-queue-'));
  const file = join(root, 'tiny.spike.yaml');
  await writeFile(file, DECISION);
  const cfg = configFromEnv(root, { SONAR_TOKEN: 't', SONAR_PROJECT_KEY_TARGET: 'k', TARGET_REPO_URL: 'https://github.com/x/target.git' });
  return { root, file, cfg };
}

describe('runQueue', () => {
  it('runs a decision end to end, disqualifies a contender whose files do not match, and writes the report', async () => {
    const { file, cfg } = await setup();
    const res = await runQueue(cfg, { mode: 'day', decisionFiles: [file], quick: true, exec: exec(), fetch: fakeFetch([]) });
    const report = await readFile(res.report ?? '', 'utf8');
    expect(report).toContain('Good morning. 1 decision tested overnight: 0 clear winners, 0 too close to call, 1 with no qualified option.');
    expect(report).toContain('You changed files you must not touch');
    const log = await readFile(join(cfg.runsDir, `${res.runId}.log`), 'utf8');
    expect(log).toMatch(/RUN_START run=day-\d{8}-\d{4} mode=day decisions=1 quick/);
    expect(log).toContain('referee   decision=tiny step=1/5 frozen sha=');
    expect(log).toContain('RUN_DONE');
    expect(log).not.toContain('SONAR_TOKEN');
    expect(await regenerateReport(cfg, res.runId)).toBe(res.report);
    await expect(regenerateReport(cfg, 'nope')).rejects.toThrow('no run nope');
  });

  it('resumes an unfinished run and logs RESUMED', async () => {
    const { file, cfg } = await setup();
    const first = await runQueue(cfg, { mode: 'night', decisionFiles: [file], quick: true, exec: exec(), fetch: fakeFetch([]) });
    const store = new RunStore(cfg.stateRoot, first.runId);
    const run = await store.loadRun();
    if (!run) throw new Error('run missing');
    await store.saveRun({ ...run, status: 'RUNNING' });
    const again = await runQueue(cfg, { mode: 'night', decisionFiles: [], quick: false, resumeOnly: true, exec: exec(), fetch: fakeFetch([]) });
    expect(again.runId).toBe(first.runId);
    const log = await readFile(join(cfg.runsDir, `${first.runId}.log`), 'utf8');
    expect(log).toContain(`RESUMED run=${first.runId} all decisions finished`);
    expect((await store.loadRun())?.restarts).toBe(1);
    await expect(runQueue(cfg, { mode: 'night', decisionFiles: [], quick: false, resumeOnly: true, exec: exec() })).rejects.toThrow('nothing to resume');
  });

  it('does not continue a leftover run of another decision in Day Mode', async () => {
    const { root, file, cfg } = await setup();
    const old = new RunStore(cfg.stateRoot, 'day-old');
    const leftover = { runId: 'day-old', mode: 'day' as const, createdAt: '2026-01-01T00:00:00Z', status: 'RUNNING' as const, restarts: 0, options: { quick: true } };
    await old.saveRun({ ...leftover, decisionFiles: [join(root, 'other.spike.yaml')] });
    const day = { mode: 'day' as const, decisionFiles: [file], quick: true };
    expect((await runQueue(cfg, { ...day, exec: exec(), fetch: fakeFetch([]) })).runId).not.toBe('day-old');
    await old.saveRun({ ...leftover, decisionFiles: [file] });
    expect((await runQueue(cfg, { ...day, exec: exec(), fetch: fakeFetch([]) })).runId).toBe('day-old');
  });

  it('stops queuing new decisions after max-hours', async () => {
    const { file, cfg } = await setup();
    const res = await runQueue(cfg, { mode: 'night', decisionFiles: [file], quick: true, maxHours: 1e-9, exec: exec(), fetch: fakeFetch([]) });
    const log = await readFile(join(cfg.runsDir, `${res.runId}.log`), 'utf8');
    expect(log).toContain('STOPPED max-hours=');
    expect(log).toContain('RUN_PAUSED');
    const store = new RunStore(cfg.stateRoot, res.runId);
    expect((await store.loadRun())?.status).toBe('PAUSED');
    // continuing gets a fresh time budget and finishes the queue in the same run
    const again = await runQueue(cfg, { mode: 'night', decisionFiles: [file], quick: true, maxHours: 1, exec: exec(), fetch: fakeFetch([]) });
    expect(again.runId).toBe(res.runId);
    expect((await store.loadRun())?.status).toBe('DONE');
    expect((await store.loadDecision('tiny'))?.state).toBe('REPORTED');
  });

  it('continues a run marked DONE by id when a decision never finished', async () => {
    const { file, cfg } = await setup();
    const res = await runQueue(cfg, { mode: 'night', decisionFiles: [file], quick: true, maxHours: 1e-9, exec: exec(), fetch: fakeFetch([]) });
    const store = new RunStore(cfg.stateRoot, res.runId);
    const run = await store.loadRun();
    if (!run) throw new Error('run missing');
    await store.saveRun({ ...run, status: 'DONE' });
    const resume = { mode: 'night' as const, decisionFiles: [], quick: false, resumeOnly: true, runId: res.runId };
    expect((await runQueue(cfg, { ...resume, exec: exec(), fetch: fakeFetch([]) })).runId).toBe(res.runId);
    await expect(runQueue(cfg, { ...resume, exec: exec() })).rejects.toThrow('nothing to resume');
  });
});

describe('doctor', () => {
  it('reports each check without printing secrets', async () => {
    const { cfg } = await setup();
    const checks = await doctor({ ...cfg, sonar: { ...cfg.sonar, token: 'super-secret' } }, fakeExec(() => ({ stdout: 'v1\n' })));
    expect(checks.find((c) => c.name === 'SONAR_TOKEN')?.detail).toBe('set');
    expect(JSON.stringify(checks)).not.toContain('super-secret');
    expect(checks.find((c) => c.name === 'target repo')?.ok).toBe(true);
    const bad = await doctor({ ...cfg, sonar: { token: '', organization: '', projectKey: '' } }, fakeExec(() => ({ code: 1, stderr: 'missing' })));
    expect(bad.filter((c) => !c.ok).map((c) => c.name)).toEqual(expect.arrayContaining(['git', 'tirion', 'SONAR_TOKEN']));
    const { targetRepoUrl: _drop, ...noTarget } = cfg;
    expect((await doctor(noTarget, fakeExec())).find((c) => c.name === 'target repo')?.detail).toBe('TARGET_REPO_URL missing');
  });
});

describe('CLI main', () => {
  it('prints help and rejects bad usage with exit code 2', async () => {
    const { root } = await setup();
    expect(await main(['--help'], root)).toBe(0);
    expect(await main(['bogus'], root)).toBe(2);
    expect(await main(['run'], root)).toBe(2);
    expect(await main(['night', join(root, 'missing-dir')], root)).toBe(2);
    expect(await main(['report'], root)).toBe(2);
  });
});
