import type { ExecFn, ExecOptions, ExecResult } from '../../src/adapters/process.js';

export interface ExecCall {
  cmd: string;
  args: readonly string[];
  opts: ExecOptions;
}

/** Fake ExecFn: records calls and answers from a handler. */
export function fakeExec(handler: (call: ExecCall) => Partial<ExecResult> = () => ({})): ExecFn & { calls: ExecCall[] } {
  const calls: ExecCall[] = [];
  const fn = (async (cmd, args, opts) => {
    const call = { cmd, args, opts };
    calls.push(call);
    return { code: 0, stdout: '', stderr: '', timedOut: false, durationMs: 5, ...handler(call) };
  }) as ExecFn & { calls: ExecCall[] };
  fn.calls = calls;
  return fn;
}

/** Fake fetch keyed by URL substring. */
export function fakeFetch(routes: Array<[string, unknown | ((url: string) => unknown)]>, status = 200) {
  const calls: string[] = [];
  const fn = async (url: string) => {
    calls.push(url);
    const hit = routes.find(([k]) => url.includes(k));
    if (!hit) return { ok: false, status: 404, json: async () => ({}) };
    const body = typeof hit[1] === 'function' ? (hit[1] as (u: string) => unknown)(url) : hit[1];
    return { ok: status < 400, status, json: async () => body };
  };
  return Object.assign(fn, { calls });
}
