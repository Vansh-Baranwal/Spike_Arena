import { describe, expect, it } from 'vitest';
import { renderAdr } from '../../../src/core/report/adr.js';
import { escapeHtml, fmt, limitsFor, margin, ranked, totalCost, verdictLabel } from '../../../src/core/report/format.js';
import { renderMorningHtml } from '../../../src/core/report/html.js';
import { incidentsFromLog } from '../../../src/core/report/index.js';
import { headline, mvp, needsYou, renderMorningMarkdown, upset, wentWrong, type MorningInput } from '../../../src/core/report/morning.js';
import { contender, evidence } from '../../fixtures/evidence.js';

const input = (over: Partial<MorningInput> = {}): MorningInput => ({
  runId: 'night-1',
  evidences: [evidence()],
  incidents: [],
  logPath: 'runs/night-1.log',
  startedAt: '2026-12-23T17:00:00Z',
  finishedAt: '2026-12-23T23:00:00Z',
  unfinished: [],
  targetRepoUrl: 'https://github.com/x/target.git',
  ...over,
});

describe('format helpers', () => {
  it('formats numbers without invented precision', () => {
    expect(fmt(undefined)).toBe('n/a');
    expect(fmt(Number.NaN)).toBe('n/a');
    expect(fmt(0)).toBe('0');
    expect(fmt(1234.5)).toBe('1,235');
    expect(fmt(12.345)).toBe('12.3');
    expect(fmt(0.012345)).toBe('0.0123');
  });

  it('ranks contenders by score and computes the margin', () => {
    const e = evidence();
    expect(ranked(e).map((c) => c.id)).toEqual(['handrolled', 'zod']);
    expect(margin(e)).toBeCloseTo(53.3);
    expect(margin(evidence({ verdict: { kind: 'NO_QUALIFIED_OPTION', scores: [], reasons: [] } }))).toBeUndefined();
  });

  it('labels verdicts, sums costs, lists limits and escapes html', () => {
    expect(verdictLabel('TOO_CLOSE_TO_CALL')).toBe('TOO CLOSE TO CALL');
    expect(verdictLabel('NO_QUALIFIED_OPTION')).toBe('NO QUALIFIED OPTION');
    expect(totalCost(evidence())).toBeCloseTo(0.02);
    expect(limitsFor('cache').length).toBe(4);
    expect(limitsFor('unknown').length).toBe(3);
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
  });
});

describe('ADR', () => {
  it('records the winner, the evidence path and the limits', () => {
    const adr = renderAdr(evidence(), 3);
    expect(adr).toContain('# ADR-003: Which validator?');
    expect(adr).toContain('Adopt **handrolled**');
    expect(adr).toContain('reports/night-20261223-1700/validation/evidence.json');
    expect(adr).toContain('What this evidence does not show');
  });

  it('never adopts an option when the call is too close', () => {
    const e = evidence({ verdict: { kind: 'TOO_CLOSE_TO_CALL', scores: [], reasons: ['CIs overlap'] } });
    const adr = renderAdr(e, 1);
    expect(adr).toContain('Status: Open');
    expect(adr).toContain('No option is adopted');
  });

  it('explains disqualifications and dropped criteria', () => {
    const e = evidence({
      contenders: [contender('zod', { qualified: false, disqualifiedReason: 'failed gate after 3 attempt(s)' })],
      scoring: { usedCriteria: [], droppedCriteria: [{ metric: 'bundle_kb', weight: 40, reason: 'not measured' }] },
      verdict: { kind: 'NO_QUALIFIED_OPTION', scores: [], reasons: ['zod: failed gate'] },
    });
    const adr = renderAdr(e, 2);
    expect(adr).toContain('Disqualified: failed gate after 3 attempt(s)');
    expect(adr).toContain('bundle (KB) (weight 40) was not used');
    expect(adr).toContain('No option qualified');
  });
});

describe('morning report', () => {
  it('opens with an honest headline', () => {
    const e2 = evidence({ decision: { ...evidence().decision, id: 'cache' }, verdict: { kind: 'TOO_CLOSE_TO_CALL', scores: [], reasons: [] } });
    expect(headline(input({ evidences: [evidence(), e2], unfinished: ['dates'] }))).toBe(
      'Good morning. 2 decisions tested overnight: 1 clear winner, 1 too close to call, 0 with no qualified option, 1 unfinished.',
    );
  });

  it('names an MVP and an upset only when the evidence supports it', () => {
    expect(mvp(input())).toContain('handrolled');
    expect(upset(input())).toContain('zero dependencies');
    const none = input({ evidences: [evidence({ verdict: { kind: 'TOO_CLOSE_TO_CALL', scores: [], reasons: [] } })] });
    expect(mvp(none)).toBeUndefined();
    expect(upset(none)).toBeUndefined();
  });

  it('reports the hardest fight when a contender needed retries', () => {
    const attempts = [1, 2, 3].map((n) => ({ attempt: n, model: 'm', exitCode: 1, timedOut: false, durationSec: 60, checks: {}, failure: 'contract tests failed' }));
    const e = evidence({ contenders: [contender('yup', { attempts, qualified: false })], verdict: { kind: 'NO_QUALIFIED_OPTION', scores: [], reasons: [] } });
    expect(upset(input({ evidences: [e] }))).toContain('needed 3 Tirion attempts and still did not qualify');
  });

  it('never presents an uncontested or untested option as a win', () => {
    const one = evidence({
      contenders: [contender('zod'), contender('valibot', { qualified: false, untested: true, disqualifiedReason: 'no finished implementation | timeout' })],
      verdict: { kind: 'UNCONTESTED', candidate: 'zod', scores: [], reasons: ['zod is the only qualified option', 'valibot: timeout'] },
    });
    const none = evidence({
      contenders: [contender('dayjs', { qualified: false, untested: true })],
      verdict: { kind: 'INCONCLUSIVE', scores: [], reasons: ['dayjs: timeout'] },
    });
    const inp = input({ evidences: [one, none] });
    const md = renderMorningMarkdown(inp);
    expect(headline(inp)).toContain('0 clear winners');
    expect(headline(inp)).toContain('1 with only one option left, 1 inconclusive');
    expect(mvp(inp)).toBeUndefined();
    expect(md).toContain('| zod | qualified | - |');
    expect(md).toContain('Not tested: no finished implementation \\| timeout');
    expect(md).toContain('This is not a win.');
    expect(needsYou(inp).join('\n')).toContain('only zod qualified (https://github.com/x/target/pull/7)');
    expect(needsYou(inp).join('\n')).toContain('dayjs never got a finished build');
    expect(renderAdr(one, 1)).toContain('No winner is declared. **zod**');
    expect(renderAdr(one, 1)).toContain('Status: Open');
    expect(renderAdr(none, 2)).toContain('not evidence against it');
    const html = renderMorningHtml(inp, { wentWrong: [], needsYou: [] });
    expect(html).toContain('qualified, not compared');
    expect(html).toContain('Not tested: no finished implementation');
  });

  it('lists what went wrong, including crashes and resumes', () => {
    const lines = wentWrong(input({ incidents: [{ at: '2026-12-23T03:12:00+05:30', text: 'arena RESUMED run=x step=4/9' }] }));
    expect(lines.join('\n')).toContain('03:12 arena RESUMED');
    expect(wentWrong(input())).toEqual(['- Nothing. Suspicious, but true.']);
  });

  it('asks for approval of winners and never claims a merge', () => {
    const lines = needsYou(input({ unfinished: ['dates'] }));
    expect(lines[0]).toContain('https://github.com/x/target/pull/7');
    expect(lines[0]).toContain('Nothing was merged');
    expect(lines.at(-1)).toContain('arena resume');
  });

  it('renders every required section in order', () => {
    const md = renderMorningMarkdown(input());
    const order = ['## Bracket', '## Winners, with evidence', '## Too close to call', '## What went wrong', '## What this does not measure', '## Needs you', '## Receipts'];
    const positions = order.map((h) => md.indexOf(h));
    expect(positions.every((p) => p > 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(md).toContain('| handrolled | winner |');
  });

  it('renders a self-contained html page with no external requests', () => {
    const html = renderMorningHtml(input(), { wentWrong: ['- a <b>bad</b> thing'], needsYou: ['- approve it'] });
    expect(html).toContain('<!doctype html>');
    expect(html).toContain('&lt;b&gt;bad&lt;/b&gt;');
    expect(html).not.toMatch(/src=|href=|@import|url\(/);
    expect(html).toContain('WINNER: handrolled');
  });
});

describe('incidentsFromLog', () => {
  it('picks crash, resume and failure lines', () => {
    const log = [
      '2026-12-23T01:00:00+05:30 arena     RUN_START run=x',
      '2026-12-23T03:12:00+05:30 arena     PROCESS_STOPPED (supervisor detected exit code=1)',
      '2026-12-23T03:12:09+05:30 arena     RESUMED run=x decision=cache contender=lru step=4/9',
      '',
    ].join('\n');
    const incidents = incidentsFromLog(log);
    expect(incidents).toHaveLength(2);
    expect(incidents[1]?.text).toBe('arena RESUMED run=x decision=cache contender=lru step=4/9');
  });
});
