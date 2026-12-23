import { describe, expect, it } from 'vitest';
import { FakeQualityGate } from '../../src/adapters/quality-gate/fake.js';
import { SonarCloudGate } from '../../src/adapters/quality-gate/sonarqube-cloud.js';
import { gateFeedback } from '../../src/adapters/quality-gate/types.js';
import { fakeFetch } from '../fixtures/fakes.js';

const status = (s: string) => ({
  projectStatus: {
    status: s,
    conditions: [
      { metricKey: 'new_coverage', status: s === 'OK' ? 'OK' : 'ERROR', actualValue: '61.0', errorThreshold: '80' },
      { metricKey: 'new_security_rating', status: 'OK' },
    ],
  },
});
const issues = { issues: [{ rule: 'typescript:S2871', severity: 'CRITICAL', message: 'sort it', component: 'proj:src/validation/impl.ts', line: 9 }] };
const measure = { component: { measures: [{ metric: 'cognitive_complexity', value: '7' }] } };

function gate(fetch: ReturnType<typeof fakeFetch>, timeoutMs = 60_000) {
  let now = 0;
  return new SonarCloudGate({
    token: 'secret',
    projectKey: 'proj',
    organization: 'org',
    fetch,
    pollMs: 10,
    timeoutMs,
    sleep: async (ms) => {
      now += ms;
    },
    now: () => now,
  });
}

describe('SonarCloudGate', () => {
  it('polls until the PR head commit is analysed, then reads gate, issues and complexity', async () => {
    let polls = 0;
    const fetch = fakeFetch([
      ['project_pull_requests', () => ({ pullRequests: [{ key: '7', analysisDate: polls++ > 1 ? '2026' : undefined, commit: { sha: polls > 2 ? 'abc' : 'old' } }] })],
      ['project_status', status('ERROR')],
      ['issues/search', issues],
      ['measures/component', measure],
    ]);
    const res = await gate(fetch).check({ pullRequest: '7', commitSha: 'abc', measureFile: 'src/validation/impl.ts' });
    expect(res.passed).toBe(false);
    expect(res.status).toBe('ERROR');
    expect(res.conditions[0]).toEqual({ metric: 'new_coverage', status: 'ERROR', actual: '61.0', threshold: '80' });
    expect(res.issues[0]).toEqual({ rule: 'typescript:S2871', severity: 'CRITICAL', message: 'sort it', file: 'src/validation/impl.ts', line: 9 });
    expect(res.cognitiveComplexity).toBe(7);
    expect(fetch.calls.filter((u) => u.includes('project_pull_requests')).length).toBeGreaterThan(1);
  });

  it('passes when the gate is OK', async () => {
    const fetch = fakeFetch([
      ['project_pull_requests', { pullRequests: [{ key: '7', analysisDate: 'x', commit: { sha: 'abc' } }] }],
      ['project_status', status('OK')],
      ['issues/search', { issues: [] }],
    ]);
    const res = await gate(fetch).check({ pullRequest: '7', commitSha: 'abc' });
    expect(res).toMatchObject({ passed: true, status: 'OK', issues: [] });
    expect(res.cognitiveComplexity).toBeUndefined();
  });

  it('fails closed with status NONE when no analysis arrives in time', async () => {
    const fetch = fakeFetch([['project_pull_requests', { pullRequests: [] }]]);
    const res = await gate(fetch, 50).check({ pullRequest: '9', commitSha: 'abc' });
    expect(res).toMatchObject({ passed: false, status: 'NONE' });
    expect(res.rawRef).toContain('no SonarQube analysis for PR 9');
  });

  it('treats an unreported measure as not measured and surfaces API errors', async () => {
    const ok = fakeFetch([
      ['project_pull_requests', { pullRequests: [{ key: '7', analysisDate: 'x', commit: { sha: 'abc' } }] }],
      ['project_status', { projectStatus: { status: 'NONE' } }],
      ['issues/search', {}],
    ]);
    const res = await gate(ok).check({ pullRequest: '7', commitSha: 'abc', measureFile: 'x.ts' });
    expect(res.status).toBe('NONE');
    expect(res.cognitiveComplexity).toBeUndefined();
    const broken = fakeFetch([['project_pull_requests', {}]], 500);
    await expect(gate(broken).check({ pullRequest: '7', commitSha: 'abc' })).rejects.toThrow('HTTP 500');
  });
});

describe('gateFeedback', () => {
  it('lists failed conditions and issues for the next attempt', () => {
    const text = gateFeedback({
      passed: false,
      status: 'ERROR',
      conditions: [{ metric: 'new_coverage', status: 'ERROR', actual: '61', threshold: '80' }, { metric: 'x', status: 'OK' }],
      issues: [{ rule: 'r', severity: 'MAJOR', message: 'm', file: 'f.ts', line: 3 }],
      rawRef: 'link',
    });
    expect(text).toContain('condition new_coverage is 61 (threshold 80)');
    expect(text).toContain('MAJOR r at f.ts:3: m');
    expect(text).not.toContain('condition x');
    expect(gateFeedback({ passed: false, status: 'NONE', conditions: [], issues: [], rawRef: 'timeout' })).toContain('no analysis result: timeout');
  });
});

describe('FakeQualityGate', () => {
  it('defaults to a passing gate and counts calls', async () => {
    const fake = new FakeQualityGate((_r, i) => (i === 0 ? { status: 'ERROR' } : {}));
    expect((await fake.check({ pullRequest: '1', commitSha: 'a' })).passed).toBe(false);
    expect((await fake.check({ pullRequest: '1', commitSha: 'b' })).passed).toBe(true);
    expect(fake.callCount).toBe(2);
  });
});
