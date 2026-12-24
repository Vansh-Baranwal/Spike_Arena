import { describe, expect, it } from 'vitest';
import { eventFromLine, eventsFromLog } from '../../../src/core/events/index.js';
import { decision, harness, runAll } from '../../fixtures/pipeline.js';

const at = '2026-12-24T22:00:00+05:30';
const line = (component: string, message: string) => eventFromLine(`${at} ${component.padEnd(9)} ${message}`);

describe('eventFromLine', () => {
  it('reads every kind of moment', () => {
    const d = 'decision=dates';
    const c = `${d} contender=zod`;
    expect(line('arena', `DECISION_START ${d} contenders=3 steps=7`)).toEqual({ at, decision: 'dates', type: 'decision_started', contenders: 3 });
    expect(line('arena', `RESUMED run=r ${d} contender=zod step=3/7 restart=2`)).toMatchObject({ type: 'resumed', restart: 2 });
    expect(line('referee', `${d} step=1/7 frozen sha=abc (2 visible)`)).toMatchObject({ type: 'rules_locked', sha: 'abc' });
    expect(line('tirion', `${c} step=2/7 attempt=1/3 BUILD_START`)).toMatchObject({ type: 'build_started', contender: 'zod', attempt: 1 });
    expect(line('tirion', `${c} step=2/7 attempt=2/3 exit=0 duration=3m29s model=google/x`)).toMatchObject({ type: 'build_ended', attempt: 2, seconds: 209, model: 'google/x' });
    expect(line('check', `${c} attempt=1 name=contract ok=false`)).toMatchObject({ type: 'check', name: 'contract', ok: false });
    expect(line('sonar', `${c} step=2/7 pr=#6 gate=OK issues=7`)).toMatchObject({ type: 'gate', ok: true, issues: 7, pullRequest: '6' });
    expect(line('contender', `${c} attempt=1 BUILD_FAILED typecheck failed: a=b`)).toMatchObject({ type: 'attempt_failed', reason: 'typecheck failed: a=b' });
    expect(line('contender', `${c} NOT_TESTED no build`)).toMatchObject({ type: 'out', tested: false, reason: 'no build' });
    expect(line('contender', `${c} DISQUALIFIED tests`)).toMatchObject({ type: 'out', tested: true });
    expect(line('bench', `${c} scenario=s1 batch=4 runs=50`)).toMatchObject({ type: 'bench', scenario: 's1', batch: 4 });
    expect(line('judge', `${d} step=5/7 scenario=s1 benchmarked 3 contender(s)`)).toMatchObject({ type: 'race_ended', scenario: 's1' });
    expect(line('judge', `${d} step=6/7 verdict=WINNER winner=zod (ahead)`)).toMatchObject({ type: 'verdict', kind: 'WINNER', pick: 'zod' });
  });

  it('ignores lines the arena does not show', () => {
    for (const [comp, msg] of [['omega', 'decision=d checkpoint'], ['arena', 'RUN_DONE run=x'], ['judge', 'decision=d benchmark step=5/7 SKIP'], ['referee', 'decision=d SKIP'], ['bench', 'decision=d contender=a scenario=s batch=1 FAILED x'], ['tirion', 'decision=d SKIP'], ['contender', 'decision=d contender=a step=2/7 SKIP'], ['constructor', 'decision=d']] as const) {
      expect(line(comp, msg)).toBeUndefined();
    }
    expect(eventFromLine('garbage')).toBeUndefined();
  });
});

describe('eventsFromLog', () => {
  it('follows a whole decision as the engine really logs it', async () => {
    const h = await harness();
    await runAll(h, decision());
    const types = eventsFromLog(h.log.lines.map((l) => `${at} ${l}`).join('\n')).map((e) => e.type);
    expect(types.slice(0, 9)).toEqual(['rules_locked', 'build_started', 'build_ended', 'check', 'check', 'check', 'check', 'check', 'gate']);
    expect(types.at(-1)).toBe('verdict');
    expect(types.filter((t) => t === 'race_ended')).toHaveLength(2);
  });
});
