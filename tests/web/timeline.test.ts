import { describe, expect, it } from 'vitest';
import type { ArenaEvent } from '../../src/core/events/index.js';
import type { RunData } from '../../src/core/report/replay.js';
import { buildTimeline, laneScale, laneY, sample, X } from '../../web/src/timeline.js';

const at = '2026-12-24T22:00:00+05:30';
type Bare = ArenaEvent extends infer E ? (E extends ArenaEvent ? Omit<E, 'at' | 'decision'> : never) : never;
const events = (list: Bare[]): ArenaEvent[] => list.map((e) => ({ at, decision: 'd', ...e }) as ArenaEvent);

const passes = (contender: string): Bare[] => [
  { type: 'build_started', contender, attempt: 1 },
  { type: 'build_ended', contender, attempt: 1, seconds: 120, model: 'm' },
  ...['install', 'typecheck', 'contract', 'holdout', 'tamper'].map((name): Bare => ({ type: 'check', contender, attempt: 1, name, ok: true })),
  { type: 'gate', contender, ok: true, issues: 0, pullRequest: '1' },
];

const contender = (id: string, lap?: number): RunData['contenders'][number] => ({
  id, name: id, qualified: lap !== undefined, tested: true, reason: '', pullRequest: '', attempts: [], metrics: {}, marks: {}, laps: lap === undefined ? {} : { s1: lap }, code: '',
});

const story: Bare[] = [
  { type: 'rules_locked', sha: 'abc' },
  ...passes('a'),
  { type: 'build_started', contender: 'b', attempt: 1 },
  { type: 'build_ended', contender: 'b', attempt: 1, seconds: 30, model: 'm' },
  { type: 'check', contender: 'b', attempt: 1, name: 'typecheck', ok: false },
  { type: 'out', contender: 'b', tested: true, reason: 'types' },
  ...passes('c'),
  { type: 'bench', contender: 'a', scenario: 's1', batch: 1 },
  { type: 'race_ended', scenario: 's1' },
  { type: 'verdict', kind: 'WINNER', pick: 'a' },
];

const run = (list: Bare[] = story): RunData => ({
  runId: 'r', decision: 'd', question: 'q', finishedAt: '', criteria: [], verdict: { kind: 'WINNER', pick: 'a' },
  contenders: [contender('a', 2), contender('b'), contender('c', 8)], events: events(list),
});

describe('buildTimeline', () => {
  const tl = buildTimeline(run());

  it('plays every movement one after the other, without jumps in place', () => {
    for (const moves of tl.moves) {
      for (const [i, m] of moves.entries()) {
        const next = moves[i + 1];
        expect(m.t1).toBeGreaterThan(m.t0);
        if (!next) continue;
        expect(next.t0).toBeGreaterThanOrEqual(m.t1 - 1e-9);
        expect([next.x0, next.y0]).toEqual([m.x1, m.y1]);
      }
    }
    expect(Number.isFinite(tl.end)).toBe(true);
    expect(tl.verdict).toBeLessThan(tl.end);
  });

  it('keeps the true ratio between lap times', () => {
    const race = tl.races[0]!;
    expect((race.finish[2]! - race.go) / (race.finish[0]! - race.go)).toBeCloseTo(4);
  });

  it('knocks over the hurdle that failed, and leaves that runner out of the race and off the podium', () => {
    expect(tl.knocked).toMatchObject([{ lane: 1, at: 0 }]);
    const end = sample(tl.moves[1]!, tl.end, { x: 0, y: 0 });
    expect(end).toMatchObject({ x: X.rest, pose: 'out' });
  });

  it('marks the moments worth jumping to', () => {
    expect(tl.marks.map((m) => m.label)).toEqual(['Rules', 'a', 'b', 'c', 'Race', 'Verdict']);
  });

  it('shows the same without the live-only events of newer logs', () => {
    const old = buildTimeline(run(story.filter((e) => e.type !== 'build_started' && e.type !== 'bench')));
    expect(old.end).toBeCloseTo(tl.end);
  });
});

describe('a live run', () => {
  it('keeps the builder working and the gate checking until news arrives', () => {
    const building = buildTimeline(run(story.slice(0, 2)));
    expect(building.hammer).toMatchObject([{ lane: 0, t1: Infinity }]);
    const waiting = buildTimeline(run(story.slice(0, 8)));
    expect(waiting.gating).toMatchObject([{ lane: 0, t1: Infinity }]);
    expect(buildTimeline(run(story.slice(0, 9))).gating[0]!.t1).toBeLessThan(Infinity);
  });

  it('never moves what was already shown when events arrive', () => {
    const holds = new Map<number, number>();
    let before = buildTimeline(run(story.slice(0, 1)), holds);
    for (let n = 1; n < story.length; n++) {
      const now = before.end + 7; // the viewer waited seven seconds for the next event
      holds.set(n, now);
      const after = buildTimeline(run(story.slice(0, n + 1)), holds);
      for (let lane = 0; lane < 3; lane++) {
        for (const t of [now * 0.3, now * 0.8, now - 0.01]) {
          const rest = { x: X.rest, y: laneY(lane, 3) };
          expect(sample(after.moves[lane]!, t, rest)).toEqual(sample(before.moves[lane]!, t, rest));
        }
      }
      before = after;
    }
  });

  it('starts an interrupted build again without two hammers', () => {
    const tl = buildTimeline(run([story[0]!, story[1]!, story[1]!, story[2]!]));
    expect(tl.hammer).toHaveLength(2);
    expect(tl.hammer[0]!.t1).toBeLessThanOrEqual(tl.hammer[1]!.t0);
  });
});

describe('the field', () => {
  it('fits every lane on the screen for any number of options', () => {
    for (let n = 1; n <= 8; n++) {
      expect(laneY(n - 1, n)).toBeLessThan(860);
      expect(laneScale(n)).toBeGreaterThan(0.35);
    }
  });
});
