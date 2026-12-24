import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FakeCodingAgent } from '../../src/adapters/coding-agent/fake.js';
import { agentError, HARD_KILL_GRACE_SEC, isProviderRefusal, parseResultJson, TirionAgent, tirionArgs } from '../../src/adapters/coding-agent/tirion.js';
import { fakeExec } from '../fixtures/fakes.js';

const SAMPLE = JSON.stringify({
  schema_version: 1,
  session_id: 'sess_abc',
  outcome: { status: 'completed' },
  exit_code: 0,
  final_text: 'Implemented zod validation.',
  tools: { calls: 12, successes: 12 },
  usage: { turn: { input_tokens: 9840, output_tokens: 37, estimated_usd_micros: 2419 } },
});

async function task(attempt = 1) {
  const logDir = await mkdtemp(join(tmpdir(), 'arena-tirion-'));
  return { worktree: '/wt/zod', prompt: 'build it', timeoutSec: 1200, logDir, attempt };
}

describe('tirionArgs', () => {
  it('builds the headless command line', async () => {
    const t = await task();
    expect(tirionArgs(t, 'p.md')).toEqual(['--cd', '/wt/zod', '--prompt', '@p.md', '--prompt-permission-mode', 'auto-approve-ask', '--allow-network=registry.npmjs.org', '--timeout', '1200', '--format', 'result-json']);
    expect(tirionArgs(t, 'p.md', { profile: 'nvidia', model: 'm' }).slice(-4)).toEqual(['--build-provider-profile', 'nvidia', '--build-base-model', 'm']);
  });
});

describe('parseResultJson', () => {
  it('reads answer, outcome, session, tokens and cost', () => {
    const r = parseResultJson(`noise\n${SAMPLE}`);
    expect(r).toMatchObject({ outcome: 'completed', finalText: 'Implemented zod validation.', sessionId: 'sess_abc', inputTokens: 9840, outputTokens: 37, toolCalls: 12 });
    expect(r.costUsd).toBeCloseTo(0.002419);
  });

  it('survives empty or broken output', () => {
    expect(parseResultJson('')).toEqual({ outcome: 'unparsed', finalText: '' });
    expect(parseResultJson('{not json')).toEqual({ outcome: 'unparsed', finalText: '' });
    expect(parseResultJson('{}')).toEqual({ outcome: 'unknown', finalText: '' });
  });
});

describe('isProviderRefusal', () => {
  it('spots quota and credit refusals but not task failures', () => {
    expect(isProviderRefusal(1, 'Google rejected request (RESOURCE_EXHAUSTED)')).toBe(true);
    expect(isProviderRefusal(1, 'HTTP 402 payment required')).toBe(true);
    expect(isProviderRefusal(1, 'tests failed')).toBe(false);
    expect(isProviderRefusal(1, 'error: provider request failed: HTTP 404 Not Found')).toBe(true);
    expect(isProviderRefusal(1, 'error: provider request failed: tcp connect error')).toBe(true);
    expect(isProviderRefusal(1, 'tool: shell, npm view x, failed: 404\nerror: interrupted')).toBe(false);
    expect(isProviderRefusal(0, 'quota')).toBe(false);
  });
});

describe('agentError', () => {
  it('reports why a failed run stopped, and nothing for a good one', () => {
    expect(agentError(1, 'tirion: failed\nerror: provider request failed: refused\n  next: retry')).toBe('provider request failed: refused');
    expect(agentError(1, "error: 404 Not Found: Not found for account 'q1g5gKq7SIgYzMXKJ9A7'")).toBe('404 Not Found: Not found for account <hidden>');
    expect(agentError(0, 'error: ignored')).toBeUndefined();
    expect(agentError(1, 'no reason')).toBeUndefined();
  });
});

describe('TirionAgent', () => {
  it('writes the prompt, runs tirion with a hard timeout and stores the output', async () => {
    const exec = fakeExec(() => ({ stdout: SAMPLE, stderr: 'tirion: completed' }));
    const agent = new TirionAgent({ bin: 'tirion', exec, now: (() => { let t = 0; return () => (t += 1000); })() });
    const t = await task(2);
    const res = await agent.build(t);
    expect(await readFile(join(t.logDir, 'prompt-2.md'), 'utf8')).toBe('build it');
    expect(exec.calls[0]?.cmd).toBe('tirion');
    expect(exec.calls[0]?.opts.timeoutMs).toBe((1200 + HARD_KILL_GRACE_SEC) * 1000);
    expect(res).toMatchObject({ exitCode: 0, timedOut: false, model: 'default', outcome: 'completed', durationMs: 1000 });
    expect(await readFile(res.stdoutPath, 'utf8')).toBe(SAMPLE);
  });

  it('reports a timeout (exit 143 or our own kill)', async () => {
    const agent = new TirionAgent({ bin: 'tirion', exec: fakeExec(() => ({ code: 143 })) });
    expect((await agent.build(await task())).timedOut).toBe(true);
    const killed = new TirionAgent({ bin: 'tirion', exec: fakeExec(() => ({ code: 1, timedOut: true })) });
    expect((await killed.build(await task())).timedOut).toBe(true);
  });

  it('moves to the next model when the provider refuses, and stays there', async () => {
    const exec = fakeExec((c) => (c.args.includes('nvidia') ? { code: 1, stderr: 'insufficient credits' } : { stdout: SAMPLE }));
    const agent = new TirionAgent({ bin: 'tirion', exec, routes: [{ profile: 'nvidia', model: 'nemo' }, { profile: 'google', model: 'flash' }] });
    const res = await agent.build(await task());
    expect(res.model).toBe('google/flash');
    expect(exec.calls).toHaveLength(2);
    await agent.build(await task(2));
    expect(exec.calls).toHaveLength(3);
    expect(agent.currentRoute()).toEqual({ profile: 'google', model: 'flash' });
  });

  it('returns the refusal when no route is left', async () => {
    const exec = fakeExec(() => ({ code: 1, stderr: 'RESOURCE_EXHAUSTED' }));
    const agent = new TirionAgent({ bin: 'tirion', exec, routes: [{ profile: 'a', model: 'b' }] });
    expect((await agent.build(await task())).exitCode).toBe(1);
    expect(exec.calls).toHaveLength(1);
  });
});

describe('FakeCodingAgent', () => {
  it('counts calls and applies the script', async () => {
    const fake = new FakeCodingAgent((_t, i) => ({ exitCode: i }));
    expect((await fake.build(await task())).exitCode).toBe(0);
    expect((await fake.build(await task())).exitCode).toBe(1);
    expect(fake.callCount).toBe(2);
  });
});
