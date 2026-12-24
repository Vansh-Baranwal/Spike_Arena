import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { configFromEnv, decisionFilesIn, loadEnvFile, newRunId, parseRoutes, resumePoint } from '../../src/runners/arena.js';
import { parseFlags } from '../../src/runners/cli/args.js';
import { nodeVersionOk } from '../../src/runners/cli/doctor.js';
import { crewWorkflow, runCrew } from '../../src/runners/omega/crew.js';
import { decision, harness } from '../fixtures/pipeline.js';

describe('arena helpers', () => {
  it('loads .env without overriding existing variables', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'arena-env-'));
    await writeFile(join(dir, '.env'), '# comment\nA=1\nB="two"\nC=keep\n\nnot a pair\n');
    const env: NodeJS.ProcessEnv = { C: 'mine' };
    loadEnvFile(join(dir, '.env'), env);
    loadEnvFile(join(dir, 'missing.env'), env);
    expect(env).toEqual({ A: '1', B: 'two', C: 'mine' });
  });

  it('parses model routes and rejects malformed ones', () => {
    expect(parseRoutes(undefined)).toEqual([]);
    expect(parseRoutes('nvidia:nvidia/nemotron, google:gemini-flash')).toEqual([
      { profile: 'nvidia', model: 'nvidia/nemotron' },
      { profile: 'google', model: 'gemini-flash' },
    ]);
    expect(() => parseRoutes('nocolon')).toThrow('profile:model');
  });

  it('builds config from env', () => {
    const cfg = configFromEnv('/root', { TIRION_BIN: 't', SONAR_TOKEN: 's', TARGET_REPO_URL: 'u', REPORT_WEBHOOK_URL: 'w' });
    expect(cfg.tirionBin).toBe('t');
    expect(cfg.sonar.token).toBe('s');
    expect(cfg.targetRepoUrl).toBe('u');
    expect(cfg.webhookUrl).toBe('w');
    expect(configFromEnv('/root', {}).tirionBin).toBe('tirion');
  });

  it('names runs by mode and local time, and lists decision files in order', async () => {
    expect(newRunId('night', new Date(2026, 11, 23, 21, 5))).toBe('night-20261223-2105');
    const dir = await mkdtemp(join(tmpdir(), 'arena-dec-'));
    await writeFile(join(dir, 'b.spike.yaml'), '');
    await writeFile(join(dir, 'a.spike.yaml'), '');
    await writeFile(join(dir, 'notes.md'), '');
    expect((await decisionFilesIn(dir)).map((f) => f.slice(-11))).toEqual(['a.spike.yaml'.slice(-11), 'b.spike.yaml'.slice(-11)]);
  });

  it('reports where a run resumes', () => {
    const d = decision();
    expect(resumePoint(d, undefined)).toEqual({ contender: '-', step: 1 });
    const base = { decisionId: 'validation', file: 'f', startedAt: 's' };
    const c = (state: 'DONE' | 'BUILDING' | 'QUEUED') => ({ id: 'x', state, attempt: 1, branch: 'b', worktree: 'w', builds: [], benchBatchesDone: {}, benchErrors: [] });
    expect(resumePoint(d, { ...base, state: 'REFEREE_READY', contenders: { fast: { ...c('DONE'), id: 'fast' }, slow: { ...c('BUILDING'), id: 'slow' } } })).toEqual({ contender: 'slow', step: 3 });
    expect(resumePoint(d, { ...base, state: 'CONTENDERS_DONE', contenders: {} })).toEqual({ contender: '-', step: 4 });
    expect(resumePoint(d, { ...base, state: 'JUDGED', contenders: {} })).toEqual({ contender: '-', step: 6 });
    expect(resumePoint(d, { ...base, state: 'REPORTED', contenders: {} })).toEqual({ contender: '-', step: 6 });
  });

  it('parses CLI flags', () => {
    expect(parseFlags(['decisions', '--quick', '--max-hours', '6.5'])).toEqual({ positional: ['decisions'], quick: true, maxHours: 6.5 });
    expect(() => parseFlags(['--max-hours', 'x'])).toThrow('positive number');
  });

  it('checks the node version', () => {
    expect(nodeVersionOk('v22.18.0')).toBe(true);
    expect(nodeVersionOk('v24.1.0')).toBe(true);
    expect(nodeVersionOk('v22.17.9')).toBe(false);
    expect(nodeVersionOk('v20.0.0')).toBe(false);
  });
});

describe('Omega crew', () => {
  it('defines Referee -> Contenders -> Judge -> Historian steps', () => {
    const wf = crewWorkflow(decision());
    const ids = (wf as unknown as { nodes: Array<{ id: string }> }).nodes.map((n) => n.id);
    expect(ids).toEqual(expect.arrayContaining(['referee', 'contender_fast', 'contender_slow', 'judge_benchmark', 'judge_verdict', 'historian']));
  });

  it('runs the whole decision through Omega and checkpoints every step', async () => {
    const h = await harness();
    const d = decision();
    const rec = await h.pipeline.record(d, 'd.yaml');
    let historianCalls = 0;
    const res = await runCrew({
      decision: d,
      rec,
      pipeline: h.pipeline,
      log: h.log,
      stateDir: h.store.dir,
      historian: async () => {
        historianCalls++;
        return 'report.md';
      },
    });
    expect(res.status).toBe('succeeded');
    expect(rec.verdict?.winner).toBe('fast');
    expect(historianCalls).toBe(1);
    expect(h.log.lines.filter((l) => l.startsWith('omega ')).length).toBeGreaterThan(5);
    // a second start finds the finished checkpoint and does nothing
    const again = await runCrew({ decision: d, rec, pipeline: h.pipeline, log: h.log, stateDir: h.store.dir, historian: async () => 'x' });
    expect(again.status).toBe('completed');
    expect(h.agent.callCount).toBe(2);
  });

  it('resumes from the saved Omega checkpoint after a crash in a contender step', async () => {
    const h = await harness();
    const d = decision();
    const rec = await h.pipeline.record(d, 'd.yaml');
    let boom = true;
    const original = h.pipeline.contender.bind(h.pipeline);
    h.pipeline.contender = async (dd, rr, id) => {
      if (id === 'slow' && boom) throw new Error('SIMULATED_CRASH');
      return original(dd, rr, id);
    };
    const ctx = { decision: d, rec, pipeline: h.pipeline, log: h.log, stateDir: h.store.dir, historian: async () => 'r', retryBackoffMs: 10 };
    const crashed = await runCrew(ctx).catch((e: Error) => ({ status: `threw ${e.message}` }));
    expect(crashed.status).not.toBe('succeeded');
    boom = false;
    const resumed = await runCrew(ctx);
    expect(resumed.status).toBe('succeeded');
    expect(h.log.lines.some((l) => l.includes('previous workflow run failed; running it again'))).toBe(true);
    expect(h.agent.calls.filter((c) => c.worktree.endsWith('fast'))).toHaveLength(1); // fast was not rebuilt
  }, 120_000);
});
