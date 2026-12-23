import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { holdoutFeedback, runCheck, scrubbedEnv, stripAnsi } from '../../src/engine/checks.js';
import { ciWidthPct, computeMetrics, metricValue, usableCriteria } from '../../src/engine/metrics.js';
import { buildContenderPrompt, seamOf, truncateFeedback } from '../../src/engine/prompt.js';
import { loadEvidence, writeReports } from '../../src/engine/reports.js';
import { writeJsonAtomic } from '../../src/engine/store/atomic.js';
import { evidence } from '../fixtures/evidence.js';
import { fakeExec } from '../fixtures/fakes.js';
import { decision } from '../fixtures/pipeline.js';

describe('prompt', () => {
  it('derives the seam and renders the same prompt for every contender except the brief', () => {
    const d = decision();
    expect(seamOf(d)).toEqual({ name: 'validation', interfaceFile: 'src/validation/index.ts', implFile: 'src/validation/impl.ts' });
    const a = buildContenderPrompt(d, 'fast');
    const b = buildContenderPrompt(d, 'slow');
    expect(a.replace('fast - Fast one.', '')).toBe(b.replace('slow - Slow one.', ''));
    expect(a).toContain('Do NOT edit the interface file, the contract tests, the holdout tests');
    expect(buildContenderPrompt(d, 'fast', 'boom')).toContain('Fix exactly this:\nboom');
    expect(() => buildContenderPrompt(d, 'nope')).toThrow('unknown contender');
  });

  it('keeps the end of long feedback', () => {
    expect(truncateFeedback('abcdef', 3)).toBe('[...truncated...]\ndef');
    expect(truncateFeedback('abc', 3)).toBe('abc');
  });
});

describe('checks', () => {
  it('strips colours, keeps the tail and flags timeouts', async () => {
    expect(stripAnsi('\u001b[31mred\u001b[39m')).toBe('red');
    const ok = await runCheck(fakeExec(() => ({ stdout: 'x'.repeat(5000) })), '/wt', { name: 'n', cmd: 'c', args: [], timeoutMs: 1 }, {});
    expect(ok.ok).toBe(true);
    expect(ok.output.length).toBe(4000);
    const slow = await runCheck(fakeExec(() => ({ timedOut: true })), '/wt', { name: 'n', cmd: 'c', args: [], timeoutMs: 9 }, {});
    expect(slow).toMatchObject({ ok: false });
    expect(slow.output).toContain('timed out after 9 ms');
  });

  it('withholds holdout details and scrubs secrets from the sandbox env', () => {
    const fb = holdoutFeedback({ ok: false, output: 'expect(x).toBe(42) // secret detail\n Test Files 1 failed\n      Tests  2 failed | 5 passed' });
    expect(fb).not.toContain('secret detail');
    expect(fb).toContain('Tests  2 failed');
    expect(scrubbedEnv({ PATH: '/bin', SONAR_TOKEN: 'x', NVIDIA_API_KEY: 'y', DB_PASSWORD: 'z' })).toEqual({ PATH: '/bin' });
  });
});

describe('metrics', () => {
  const batches = [
    { scenario: 'a', batch: 0, samplesMs: [1, 2, 3, 4], heapUsedMb: 5, opsPerRun: 10 },
    { scenario: 'b', batch: 0, samplesMs: [2, 2, 2, 2], heapUsedMb: 7, opsPerRun: 10 },
  ];

  it('computes p95 with a CI, throughput and heap', () => {
    const m = computeMetrics({ batches, bundleKb: 3, cognitiveComplexity: 4, sonarIssues: 0 });
    expect(m.p95_latency_ms).toBeCloseTo((3.85 + 2) / 2);
    expect(m.ci.p95_latency_ms?.low).toBeLessThanOrEqual(m.p95_latency_ms ?? 0);
    expect(m.heap_mb).toBe(7);
    expect(m.throughput_ops_sec).toBeGreaterThan(0);
    expect(metricValue(m, 'bundle_kb')).toBe(3);
    expect(metricValue(m, 'perScenario')).toBeUndefined();
    expect(computeMetrics({ batches: [] }).p95_latency_ms).toBeUndefined();
  });

  it('measures CI width and drops criteria nobody measured', () => {
    expect(ciWidthPct(10, { low: 9, high: 11 })).toBe(20);
    expect(ciWidthPct(0, { low: 0, high: 0 })).toBe(0);
    const m1 = computeMetrics({ batches, bundleKb: 3 });
    const m2 = computeMetrics({ batches });
    const { criteria, dropped } = usableCriteria(
      [
        { metric: 'p95_latency_ms', weight: 60 },
        { metric: 'bundle_kb', weight: 40 },
      ],
      [m1, m2],
    );
    expect(criteria).toEqual([{ metric: 'p95_latency_ms', weight: 100 }]);
    expect(dropped.map((d) => d.metric)).toEqual(['bundle_kb']);
    expect(usableCriteria([{ metric: 'x', weight: 1 }], [m1]).criteria).toEqual([]);
  });
});

describe('reports', () => {
  it('writes report.md, report.html, ADRs and posts the webhook', async () => {
    const root = await mkdtemp(join(tmpdir(), 'arena-rep-'));
    const e = evidence();
    await writeJsonAtomic(join(root, 'reports', e.runId, 'validation', 'evidence.json'), e);
    const log = join(root, 'run.log');
    await writeFile(log, '2026-12-23T03:12:00+05:30 arena RESUMED run=x step=2/6\n');
    const posts: string[] = [];
    const out = await writeReports({
      reportsDir: join(root, 'reports'),
      runId: e.runId,
      logPath: log,
      startedAt: 's',
      finishedAt: 'f',
      unfinished: [],
      targetRepoUrl: 'https://github.com/x/target',
      webhookUrl: 'https://hooks.example/x',
      post: async (_u, body) => {
        posts.push(body);
      },
    });
    expect(await readFile(out.md, 'utf8')).toContain('03:12 arena RESUMED');
    expect(await readFile(out.html, 'utf8')).toContain('<!doctype html>');
    expect(out.adrs).toHaveLength(1);
    expect(posts[0]).toContain('Good morning.');
    expect(await loadEvidence(join(root, 'nope'), 'x')).toEqual([]);
  });
});
