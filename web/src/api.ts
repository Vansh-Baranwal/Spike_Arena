import type { RunData } from './data.js';

export interface DecisionCard { id: string; question: string; options: string[] }
export interface RunCard { run: string; decision: string; question: string; finishedAt: string }
export interface Home { decisions: DecisionCard[]; runs: RunCard[] }

export type Care = 'speed' | 'size' | 'memory' | 'simplicity' | 'cleanliness';
export interface Plan {
  question: string;
  job: string;
  rules: string[];
  options: { name: string; brief: string; package: string }[];
  races: { name: string; what: string }[];
  cares: Record<Care, number>;
}

export type Session =
  | { stage: 'idle'; error?: string }
  | { stage: 'scouting' }
  | { stage: 'course'; step: string; attempt: number; plan: Plan }
  | { stage: 'running'; run?: RunData; canStop: boolean }
  | { stage: 'done'; run: RunData };

async function answer<T>(res: Response): Promise<T> {
  const body = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(body.error ?? 'Something went wrong.');
  return body;
}

const post = <T>(path: string, body: unknown): Promise<T> =>
  fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => answer<T>(r));

/** Undefined on the public site: there is no engine behind it, only replays. */
export async function home(): Promise<Home | undefined> {
  const res = await fetch('./api/home').catch(() => undefined);
  return res?.ok && res.headers.get('content-type')?.includes('json') ? ((await res.json()) as Home) : undefined;
}
export const scout = (text: string): Promise<Plan> => post('./api/scout', { text });
export const start = (what: { plan: Plan } | { decision: string }, quick: boolean): Promise<void> => post('./api/start', { ...what, quick });
export const stop = (): Promise<void> => post('./api/stop', {});
export const replay = (run: string, decision: string): Promise<RunData> => fetch(`./api/replay?${new URLSearchParams({ run, decision })}`).then((r) => answer<RunData>(r));

export function follow(listener: (s: Session) => void): void {
  new EventSource('./api/live').onmessage = (e) => listener(JSON.parse(e.data as string) as Session);
}
