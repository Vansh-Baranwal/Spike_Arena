import type { RunData } from './data.js';

export type Pose = 'idle' | 'run' | 'jump' | 'fall' | 'wait' | 'out' | 'cheer';

/** One stretch of movement. Everything on screen is a function of time, so the replay can be scrubbed freely. */
export interface Move { t0: number; t1: number; x0: number; x1: number; y0: number; y1: number; hop: number; pose: Pose }
/** A thing that is on during a stretch of time (a lifted barrier, a hammering beaver, a held-up card). */
export interface Span { t0: number; t1: number; lane: number }

export interface Timeline {
  end: number;
  moves: Move[][];
  beaver: Move[];
  hammer: Span[];
  stamp: number;
  /** Barrier up. */
  open: Span[];
  /** Hurdle knocked over: `at` is 0..2. */
  knocked: (Span & { at: number })[];
  /** Course cleared for the race. */
  cleared: number;
  /** The judge is timing this workload, before the result is known. */
  timing: (Pick<Span, 't0' | 't1'> & { name: string })[];
  /** Waiting for the quality gate's answer. */
  gating: Span[];
  races: { t0: number; go: number; t1: number; name: string; laps: (number | undefined)[]; finish: number[] }[];
  verdict: number;
  podium: number;
  marks: { t: number; label: string }[];
}

export const W = 1600;
export const X = { bench: 335, rest: 165, builder: 250, hurdles: [500, 650, 800], gate: 985, box: 1130, start: 330, finish: 1210 };
const HURDLES: Record<string, number> = { typecheck: 0, contract: 1, holdout: 2 };
export const PODIUM = 760;
export const podiumGap = (n: number): number => Math.min(190, 760 / n);
export const podiumX = (i: number, n: number): number => PODIUM + (i - (n - 1) / 2) * podiumGap(n);
/** The slowest runner takes this long; the others keep their true ratio to it. */
const SLOWEST_LAP = 4.6;

export const laneGap = (n: number): number => Math.min(165, 350 / Math.max(1, n - 1));
export const laneY = (i: number, n: number): number => 478 + i * laneGap(n);
/** Figures and hurdles shrink with their lane, so nobody stands in front of a neighbour. */
export const laneScale = (n: number): number => Math.min(0.95, laneGap(n) / 125);

/**
 * Turns events into choreography. `holds` (event index -> time) says when an event arrived during a live run, so
 * that adding events only ever continues the timeline and never moves what was already shown.
 */
export function buildTimeline(run: RunData, holds: ReadonlyMap<number, number> = new Map()): Timeline {
  const n = run.contenders.length;
  const lane = new Map(run.contenders.map((c, i) => [c.id, i]));
  const at = run.contenders.map((_, i) => ({ x: X.rest, y: laneY(i, n), t: 0 }));
  const out = new Set<number>();
  const tl: Timeline = { end: 0, moves: at.map(() => []), beaver: [], hammer: [], stamp: 0, open: [], knocked: [], cleared: Infinity, timing: [], gating: [], races: [], verdict: Infinity, podium: Infinity, marks: [] };
  let t = 0.8;
  let beaverY = laneY(0, n);

  const go = (i: number, x: number, dur: number, pose: Pose, hop = 0, from = t, y = at[i]!.y): number => {
    const p = at[i]!;
    tl.moves[i]!.push({ t0: from, t1: from + dur, x0: p.x, x1: x, y0: p.y, y1: y, hop, pose });
    p.x = x;
    p.y = y;
    return from + dur;
  };
  const walk = (i: number, x: number, speed = 330): number => go(i, x, Math.max(0.25, Math.abs(at[i]!.x - x) / speed), 'run');

  /** Trips, sits dazed for a moment, then goes back to the bench for the next attempt. */
  const stumble = (i: number): void => {
    t = go(i, at[i]!.x + 14, 0.9, 'fall');
  };

  const endAll = (spans: { t1: number }[]): void => {
    const last = spans.at(-1);
    if (last?.t1 === Infinity) last.t1 = t;
  };

  const startBuild = (i: number, attempt: number): void => {
    endAll(tl.hammer); // an interrupted build is started again
    tl.marks.push({ t, label: attempt > 1 ? `Try ${attempt}` : run.contenders[i]!.name });
    const back = Math.abs(at[i]!.x - X.rest) > 5 ? walk(i, X.rest, 520) : t;
    tl.beaver.push({ t0: t, t1: t + 0.6, x0: X.builder, x1: X.builder, y0: beaverY, y1: at[i]!.y, hop: 30, pose: 'jump' });
    beaverY = at[i]!.y;
    t = Math.max(back, t + 0.6);
    tl.hammer.push({ t0: t, t1: Infinity, lane: i });
  };

  const endBuild = (i: number, attempt: number, seconds: number): void => {
    const open = tl.hammer.at(-1);
    if (open?.t1 !== Infinity || open.lane !== i) startBuild(i, attempt);
    // a longer real build hammers longer, within watchable limits
    t = Math.max(t, tl.hammer.at(-1)!.t0 + Math.min(3.6, Math.max(1.5, seconds / 90)));
    endAll(tl.hammer);
  };

  const clear = (): void => {
    if (tl.cleared !== Infinity) return;
    tl.cleared = t;
    tl.marks.push({ t, label: 'Race' });
    t += 0.5;
  };

  const check = (i: number, name: string, ok: boolean): void => {
    if (name === 'tamper' && ok) {
      t = walk(i, X.gate - 62);
      tl.gating.push({ t0: t, t1: Infinity, lane: i });
    }
    const h = HURDLES[name];
    if (h === undefined) return;
    const x = X.hurdles[h]!;
    t = walk(i, x - 48);
    if (ok) {
      t = go(i, x + 48, 0.55, 'jump', 92);
      return;
    }
    t = go(i, x + 6, 0.28, 'jump', 34);
    tl.knocked.push({ t0: t - 0.08, t1: t + 1.4, lane: i, at: h });
    stumble(i);
  };

  const race = (name: string): void => {
    const laps = run.contenders.map((c) => c.laps[name]);
    const slowest = Math.max(...laps.map((l) => l ?? 0));
    if (slowest <= 0) return;
    const racers = laps.flatMap((l, i) => (l === undefined ? [] : [i]));
    clear();
    endAll(tl.timing);
    const t0 = t;
    const ready = Math.max(...racers.map((i) => go(i, X.start, Math.abs(at[i]!.x - X.start) / 950 + 0.15, 'run', 0, t0)));
    const start = ready + 0.75;
    const finish = laps.map(() => 0);
    for (const i of racers) finish[i] = go(i, X.finish + 45, (laps[i]! / slowest) * SLOWEST_LAP, 'run', 0, start);
    t = Math.max(...finish) + 1.1;
    tl.races.push({ t0, go: start, t1: t, name, laps, finish });
  };

  for (const [k, e] of run.events.entries()) {
    t = Math.max(t, holds.get(k) ?? 0);
    const i = 'contender' in e ? (lane.get(e.contender) ?? -1) : -1;
    if ('contender' in e && i < 0) continue;
    switch (e.type) {
      case 'rules_locked':
        tl.stamp = t + 0.7;
        tl.marks.push({ t, label: 'Rules' });
        t += 2.5;
        break;
      case 'build_started':
        startBuild(i, e.attempt);
        break;
      case 'build_ended':
        endBuild(i, e.attempt, e.seconds);
        break;
      case 'check':
        check(i, e.name, e.ok);
        break;
      case 'gate':
        endAll(tl.gating);
        t = walk(i, X.gate - 62) + 0.55;
        if (e.ok) {
          tl.open.push({ t0: t - 0.15, t1: t + 1.1, lane: i });
          t += 0.2;
          t = walk(i, X.box);
        } else {
          t = go(i, X.gate - 40, 0.2, 'jump', 10);
          stumble(i);
        }
        break;
      case 'out':
        endAll(tl.gating);
        out.add(i);
        t = go(i, X.rest, 1, 'run');
        go(i, X.rest, 0.1, 'out');
        break;
      case 'bench':
        clear();
        if (tl.timing.at(-1)?.t1 !== Infinity) tl.timing.push({ t0: t, t1: Infinity, name: e.scenario });
        break;
      case 'race_ended':
        race(e.scenario);
        break;
      case 'verdict': {
        tl.podium = t;
        tl.marks.push({ t, label: 'Verdict' });
        const on = run.contenders.flatMap((c, k) => (c.qualified ? [k] : []));
        const landed = on.map((k, slot) => go(k, podiumX(slot, on.length), 1.1, 'jump', 150, t + slot * 0.18, 742));
        t = Math.max(t, ...landed) + 0.3;
        tl.verdict = t;
        t += 1.6;
        break;
      }
    }
  }
  tl.end = t;
  return tl;
}

const ease = (p: number): number => p * p * (3 - 2 * p);

export interface Sample { x: number; y: number; hop: number; pose: Pose; p: number; dir: 1 | -1 }

export function sample(moves: readonly Move[], t: number, rest: { x: number; y: number }): Sample {
  let last: Move | undefined;
  for (const m of moves) {
    if (m.t0 > t) break;
    last = m;
  }
  if (!last) return { ...rest, hop: 0, pose: 'idle', p: 0, dir: 1 };
  const p = Math.min(1, (t - last.t0) / (last.t1 - last.t0));
  // racers and runners move at an even pace, so distances can be compared; jumps ease
  const q = last.pose === 'run' ? p : ease(p);
  const done = p >= 1;
  return {
    x: last.x0 + (last.x1 - last.x0) * q,
    y: last.y0 + (last.y1 - last.y0) * q,
    hop: last.hop * 4 * p * (1 - p),
    pose: done ? (last.pose === 'out' ? 'out' : 'wait') : last.pose,
    p,
    dir: last.x1 < last.x0 - 1 && !done ? -1 : 1,
  };
}

export const active = <T extends { t0: number; t1: number }>(spans: readonly T[], t: number): T[] => spans.filter((s) => t >= s.t0 && t < s.t1);
