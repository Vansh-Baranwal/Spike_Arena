import type { ExecFn } from '../adapters/process.js';
import type { CheckResult } from './store/run-store.js';

const OUTPUT_KEEP = 4000;

export interface CheckSpec {
  name: string;
  cmd: string;
  args: string[];
  timeoutMs: number;
}

/** The checks every contender attempt must pass, in order. Holdout runs after holdout/ is restored. */
export const BUILD_CHECKS: readonly CheckSpec[] = [
  { name: 'install', cmd: 'npm', args: ['install', '--no-audit', '--no-fund'], timeoutMs: 600_000 },
  { name: 'typecheck', cmd: 'npx', args: ['tsc', '--noEmit'], timeoutMs: 300_000 },
  { name: 'contract', cmd: 'npx', args: ['vitest', 'run', 'tests'], timeoutMs: 300_000 },
];

export const HOLDOUT_CHECK: CheckSpec = { name: 'holdout', cmd: 'npx', args: ['vitest', 'run', 'holdout'], timeoutMs: 300_000 };

/** Strips ANSI colour codes so stored evidence and feedback stay readable. */
export function stripAnsi(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\u001b\[[0-9;]*m/g, '');
}

export async function runCheck(exec: ExecFn, cwd: string, spec: CheckSpec, env: NodeJS.ProcessEnv): Promise<CheckResult> {
  const res = await exec(spec.cmd, spec.args, { cwd, timeoutMs: spec.timeoutMs, env });
  const output = stripAnsi(`${res.stdout}\n${res.stderr}`).trim();
  const tail = output.length > OUTPUT_KEEP ? output.slice(output.length - OUTPUT_KEEP) : output;
  return { ok: res.code === 0 && !res.timedOut, output: res.timedOut ? `timed out after ${spec.timeoutMs} ms\n${tail}` : tail };
}

/**
 * Holdout tests stay hidden from contenders, so their feedback only says how many failed,
 * never which assertions.
 */
export function holdoutFeedback(result: CheckResult): string {
  const summary = result.output
    .split('\n')
    .filter((l) => /Tests\s+\d|Test Files/.test(l))
    .join('\n');
  return `Hidden holdout tests failed (details are withheld so they stay hidden).\n${summary}`.trim();
}

/** Environment for running untrusted contender code: no tokens or keys. */
export function scrubbedEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) {
    if (!/(TOKEN|KEY|SECRET|PASSWORD|CREDENTIAL)/i.test(k)) out[k] = v;
  }
  return out;
}
