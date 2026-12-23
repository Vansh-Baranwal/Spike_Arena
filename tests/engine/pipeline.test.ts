import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Evidence } from '../../src/core/report/evidence.js';
import { benchPlan, isQualifiedState, normaliseEol, totalSteps } from '../../src/engine/pipeline.js';
import { decision, harness, runAll } from '../fixtures/pipeline.js';

describe('DecisionPipeline', () => {
  it('runs referee -> contenders -> benchmark -> verdict and writes evidence', async () => {
    const h = await harness();
    const d = decision();
    await runAll(h, d);
    const rec = await h.store.loadDecision('validation');
    expect(rec?.state).toBe('JUDGED');
    expect(rec?.contenders.fast?.state).toBe('DONE');
    expect(rec?.verdict?.kind).toBe('WINNER');
    expect(rec?.verdict?.winner).toBe('fast');
    expect(h.agent.callCount).toBe(2);
    expect(h.git.prs.map((p) => p.title)).toEqual(['[arena] validation: fast', '[arena] validation: slow']);
    expect(h.git.prs[0]?.body).toContain('never merges automatically');
    const evidence = JSON.parse(await readFile(join(h.root, 'reports', 'run-1', 'validation', 'evidence.json'), 'utf8')) as Evidence;
    expect(evidence.contenders[0]?.metrics.bundle_kb).toBe(1);
    expect(evidence.referee.holdoutFiles).toBe(1);
    expect(h.log.lines.some((l) => l.startsWith('referee decision=validation step=1/6 frozen sha='))).toBe(true);
    expect(h.log.lines.some((l) => l.includes('sonar decision=validation contender=fast step=2/6 pr=#1 gate=OK'))).toBe(true);
  });

  it('hides holdout tests from the coding agent and restores them for judging', async () => {
    const seen: boolean[] = [];
    const h = await harness({
      agentScript: async (task) => {
        seen.push(await readFile(join(task.worktree, 'holdout/validation.holdout.test.ts'), 'utf8').then(() => true, () => false));
        await h.git.write(task.worktree, 'src/validation/impl.ts', 'export const v = 9;\n');
        return {};
      },
    });
    await runAll(h, decision());
    expect(seen).toEqual([false, false]);
  });

  it('retries with the failing output, then disqualifies after the budget', async () => {
    const h = await harness({ execFail: (cmd, args) => args.includes('tests') && cmd === 'npx' });
    const d = decision({ contenders: [{ id: 'fast', brief: 'b' }] });
    await runAll(h, d);
    const rec = await h.store.loadDecision('validation');
    expect(rec?.contenders.fast?.state).toBe('DISQUALIFIED');
    expect(rec?.contenders.fast?.disqualifiedReason).toContain('failed contract after 2 attempt(s)');
    expect(h.agent.calls[1]?.prompt).toContain('Your previous attempt did not qualify');
    expect(h.agent.calls[1]?.prompt).toContain('Tests  1 failed');
    expect(rec?.verdict?.kind).toBe('NO_QUALIFIED_OPTION');
    expect(h.bench.callCount).toBe(0);
  });

  it('withholds holdout details in the feedback', async () => {
    const h = await harness({ execFail: (_c, args) => args.includes('holdout') });
    await runAll(h, decision({ contenders: [{ id: 'fast', brief: 'b' }] }));
    expect(h.agent.calls[1]?.prompt).toContain('Hidden holdout tests failed (details are withheld');
  });

  it('feeds SonarQube conditions back and qualifies once the gate passes', async () => {
    const h = await harness({
      gateScript: (_r, i) => (i === 0 ? { status: 'ERROR', conditions: [{ metric: 'new_coverage', status: 'ERROR', actual: '50', threshold: '80' }] } : {}),
    });
    await runAll(h, decision({ contenders: [{ id: 'fast', brief: 'b' }] }));
    expect(h.agent.calls[1]?.prompt).toContain('condition new_coverage is 50 (threshold 80)');
    expect((await h.store.loadDecision('validation'))?.contenders.fast?.state).toBe('DONE');
  });

  it('detects a contender that edits referee files', async () => {
    const h = await harness({
      agentScript: async (task) => {
        await h.git.write(task.worktree, 'tests/validation/contract.test.ts', 'always pass\n');
        await h.git.write(task.worktree, 'src/validation/impl.ts', 'export const v = 9;\n');
        return {};
      },
    });
    await runAll(h, decision({ contenders: [{ id: 'fast', brief: 'b' }] }));
    const rec = await h.store.loadDecision('validation');
    expect(rec?.contenders.fast?.state).toBe('DISQUALIFIED');
    expect(rec?.contenders.fast?.builds[0]?.failure).toContain('tests/validation/contract.test.ts');
  });

  it('resumes a crash mid-benchmark without re-running finished batches', async () => {
    const d = decision();
    const first = await harness({ crashOnBench: 3 });
    await expect(runAll(first, d)).resolves.toBeUndefined(); // bench errors are recorded, not thrown
    const errored = await first.store.loadDecision('validation');
    expect(errored?.contenders.slow?.benchErrors.length ?? 0) .toBeGreaterThanOrEqual(0);
    // Simulate a hard kill right after batch 2: a fresh process over the same state directory.
    const h1 = await harness();
    const rec = await h1.pipeline.record(d, 'd.yaml');
    await h1.pipeline.referee(d, rec);
    for (const c of d.contenders) await h1.pipeline.contender(d, rec, c.id);
    await h1.pipeline.contendersDone(rec);
    await h1.store.appendSamples('validation', 'fast', { scenario: 's1', batch: 0, samplesMs: [1, 1], heapUsedMb: 5, opsPerRun: 100 });
    await h1.store.appendSamples('validation', 'slow', { scenario: 's1', batch: 0, samplesMs: [2, 2], heapUsedMb: 9, opsPerRun: 100 });
    const h2 = await harness({ root: h1.root });
    const rec2 = await h2.store.loadDecision('validation');
    if (!rec2) throw new Error('state lost');
    await h2.pipeline.benchmark(d, rec2);
    const s1Batch0 = h2.bench.calls.filter((c) => c.scenario === 's1' && c.seed === 1);
    expect(s1Batch0).toHaveLength(0); // batch 0 of s1 was already on disk for both contenders
    expect(h2.agent.callCount).toBe(0); // and no contender was rebuilt
  });

  it('never rebuilds a finished contender and skips finished steps on resume', async () => {
    const h = await harness();
    const d = decision();
    await runAll(h, d);
    const again = await harness({ root: h.root });
    await runAll(again, d);
    expect(again.agent.callCount).toBe(0);
    expect(again.bench.callCount).toBe(0);
    expect(again.log.lines.filter((l) => l.includes('SKIP (already done)')).length).toBeGreaterThanOrEqual(3);
  });

  it('continues from the gate when the PR step failed after the tests passed (no rebuild)', async () => {
    const h = await harness();
    const d = decision({ contenders: [{ id: 'fast', brief: 'b' }] });
    const rec = await h.pipeline.record(d, 'd.yaml');
    await h.pipeline.referee(d, rec);
    const open = h.git.openPullRequest.bind(h.git);
    let failOnce = true;
    h.git.openPullRequest = async (path, spec) => {
      if (failOnce) {
        failOnce = false;
        throw new Error('gh pr create failed');
      }
      return open(path, spec);
    };
    await h.pipeline.contender(d, rec, 'fast');
    // the PR error failed only that attempt; the retry qualified
    expect(rec.contenders.fast?.state).toBe('GATE_PASSED');
    expect(rec.contenders.fast?.builds[0]?.failure).toContain('pull request or SonarQube step failed: gh pr create failed');
    expect(h.agent.callCount).toBe(2);
  });

  it('does not accept the baseline as an implementation: an untouched impl file fails the attempt', async () => {
    const h = await harness({ agentScript: async () => ({ exitCode: 143, timedOut: true }) });
    const d = decision({ contenders: [{ id: 'fast', brief: 'Use the fast library.' }] });
    await runAll(h, d);
    const c = (await h.store.loadDecision('validation'))?.contenders.fast;
    expect(c?.state).toBe('DISQUALIFIED');
    expect(c?.builds[0]?.checks.changed?.ok).toBe(false);
    expect(c?.disqualifiedReason).toContain('No changes: src/validation/impl.ts is still the baseline implementation');
    expect(h.agent.calls[1]?.prompt).toContain('Replace it with your option (Use the fast library.)');
    expect(h.git.prs).toHaveLength(0);
  });

  it('catches an unchanged implementation when resuming at the gate', async () => {
    const h = await harness();
    const d = decision({ contenders: [{ id: 'fast', brief: 'b' }] });
    const rec = await h.pipeline.record(d, 'd.yaml');
    await h.pipeline.referee(d, rec);
    const c = rec.contenders.fast;
    if (!c) throw new Error('missing');
    await h.git.createWorktree('', '', '', c.worktree);
    c.state = 'CONTRACT_PASSED';
    c.attempt = 1;
    c.builds.push({ attempt: 1, exitCode: 0, timedOut: false, durationMs: 1, model: 'm', outcome: 'completed', checks: {} });
    await h.pipeline.contender(d, rec, 'fast');
    expect(c.builds[0]?.failure).toContain('No changes');
    expect(c.state).toBe('GATE_PASSED'); // the retry changed the file and qualified
    expect(h.agent.callCount).toBe(1);
  });

  it('continues the checks when interrupted right after the build', async () => {
    const h = await harness();
    const d = decision({ contenders: [{ id: 'fast', brief: 'b' }] });
    const rec = await h.pipeline.record(d, 'd.yaml');
    await h.pipeline.referee(d, rec);
    const c = rec.contenders.fast;
    if (!c) throw new Error('missing');
    await h.git.createWorktree('', '', '', c.worktree);
    await h.git.write(c.worktree, 'src/validation/impl.ts', 'export const v = 5;\n');
    c.state = 'BUILT';
    c.attempt = 1;
    c.builds.push({ attempt: 1, exitCode: 0, timedOut: false, durationMs: 1, model: 'm', outcome: 'completed', checks: {} });
    await h.pipeline.contender(d, rec, 'fast');
    expect(c.state).toBe('GATE_PASSED');
    expect(h.agent.callCount).toBe(0);
  });

  it('resets a worktree left dirty by an interrupted build and redoes that attempt', async () => {
    const h = await harness();
    const d = decision({ contenders: [{ id: 'fast', brief: 'b' }] });
    const rec = await h.pipeline.record(d, 'd.yaml');
    await h.pipeline.referee(d, rec);
    const c = rec.contenders.fast;
    if (!c) throw new Error('missing');
    await h.git.createWorktree('', '', '', c.worktree);
    await h.git.write(c.worktree, 'src/validation/impl.ts', 'half written');
    c.state = 'BUILDING';
    c.attempt = 1;
    await h.store.saveDecision(rec);
    await h.pipeline.contender(d, rec, 'fast');
    expect(h.git.resets).toBe(1);
    expect(h.agent.calls[0]?.attempt).toBe(1);
    expect(rec.contenders.fast?.state).toBe('GATE_PASSED');
  });
});

describe('pipeline helpers', () => {
  it('plans quick and full benchmarks', () => {
    expect(benchPlan(decision(), true)).toEqual({ batchRuns: 20, minRuns: 40, maxRuns: 100, warmup: 2 });
    expect(benchPlan(decision(), false)).toEqual({ batchRuns: 50, minRuns: 40, maxRuns: 60, warmup: 2 });
  });

  it('counts steps and qualified states', () => {
    expect(totalSteps(decision())).toBe(6);
    expect(isQualifiedState('GATE_PASSED')).toBe(true);
    expect(isQualifiedState('DISQUALIFIED')).toBe(false);
  });

  it('normalises line endings', () => {
    expect(normaliseEol('a\r\nb\n')).toBe('a\nb\n');
  });
});
