import type { RunData } from './data.js';

export interface DecisionCard { id: string; project?: string; question: string; options: string[] }
export interface RunCard { run: string; decision: string; question: string; finishedAt: string }
export interface Home { decisions: DecisionCard[]; runs: RunCard[] }

export type Care = 'speed' | 'size' | 'memory' | 'simplicity' | 'cleanliness';
export interface Plan {
  question: string;
  job: string;
  rules: string[];
  options: { name: string; brief: string; package: string; current?: boolean }[];
  races: { name: string; what: string }[];
  cares: Record<Care, number>;
  project?: { path: string; target: string };
}

export interface Folder { path: string; up: string; project: boolean; folders: string[]; files: string[]; drives: string[] }
export interface Account {
  person?: { name: string; email: string; picture: string };
  canSignIn: boolean;
  model?: { provider: string; model: string };
  sonar: boolean;
  welcomed: boolean;
  providers: { id: string; name: string; keyPage: string; model: string; free: boolean }[];
  sonarKeyPage: string;
  repo: string;
}
export interface Applied { files: string[]; backup: string; install: boolean }
export interface OptionRef { run: string; decision: string; option: string }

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
const get = <T>(path: string, query: Record<string, string> = {}): Promise<T> => fetch(`${path}?${new URLSearchParams(query)}`).then((r) => answer<T>(r));
export const account = (): Promise<Account> => get('./api/account');
export const login = (): Promise<{ url: string }> => post('./api/login', {});
export const logout = (): Promise<Account> => post('./api/logout', {});
export const setModel = (provider: string, key: string, model: string): Promise<Account> => post('./api/model', { provider, key, model });
export const setSonar = (token: string, organization: string): Promise<Account> => post('./api/sonar', { token, organization });
export const welcomed = (): Promise<Account> => post('./api/welcomed', {});
export const folder = (path: string, files: boolean): Promise<Folder> => get('./api/folder', { path, files: files ? 'yes' : '' });
export const apply = (what: OptionRef): Promise<Applied> => post('./api/apply', what);
export const save = (what: OptionRef, folder: string): Promise<void> => post('./api/save', { ...what, folder });
export const scout = (text: string, project?: { path: string; target: string }): Promise<Plan> => post('./api/scout', { text, ...project });
export const start = (what: { plan: Plan } | { decision: string }, quick: boolean): Promise<void> => post('./api/start', { ...what, quick });
export const stop = (): Promise<void> => post('./api/stop', {});
export const replay = (run: string, decision: string): Promise<RunData> => fetch(`./api/replay?${new URLSearchParams({ run, decision })}`).then((r) => answer<RunData>(r));

export function follow(listener: (s: Session) => void): void {
  new EventSource('./api/live').onmessage = (e) => listener(JSON.parse(e.data as string) as Session);
}
