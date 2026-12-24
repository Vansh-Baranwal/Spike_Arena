import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ExecFn } from '../process.js';
import type { BuildResult, BuildTask, CodingAgent } from './types.js';

/** A provider profile + model Tirion can be pointed at with --build-provider-profile/--build-base-model. */
export interface ModelRoute {
  profile: string;
  model: string;
}

export interface TirionAgentOptions {
  bin: string;
  exec: ExecFn;
  /** Tried in order. The next route is used when a provider refuses the run (quota, credits, rate limit). */
  routes?: readonly ModelRoute[];
  env?: NodeJS.ProcessEnv;
  now?: () => number;
}

/** Network a contender build may reach (npm installs only). */
export const NETWORK_ALLOW = '--allow-network=registry.npmjs.org';

/** Extra seconds after Tirion's own --timeout before we kill the process tree ourselves. */
export const HARD_KILL_GRACE_SEC = 60;

const PROVIDER_REFUSAL = /RESOURCE_EXHAUSTED|quota|insufficient[_ ]credits|credit balance|payment required|\b402\b|rate.?limit/i;

/** Checked only against Tirion's own final error line: tool output may contain a 404 of its own. */
const PROVIDER_GONE = /\b404\b|not found for account|connect error|connection refused/i;

/** True when a failed run was refused by the model provider (or never reached it) rather than failing on the task. */
export function isProviderRefusal(exitCode: number, stderr: string): boolean {
  if (exitCode === 0) return false;
  return PROVIDER_REFUSAL.test(stderr) || PROVIDER_GONE.test(agentError(exitCode, stderr) ?? '');
}

/** The last "error: ..." line Tirion printed, when the run failed. */
export function agentError(exitCode: number, stderr: string): string | undefined {
  if (exitCode === 0) return undefined;
  const line = stderr.split(/\r?\n/).filter((l) => l.startsWith('error: ')).at(-1);
  // this text ends up in committed logs and reports, so provider account ids are masked
  return line?.slice('error: '.length).replace(/\b(account|org|organization|project)(\s+|=|: ?)['"]?[\w-]{12,}['"]?/gi, '$1 <hidden>').trim().slice(0, 300);
}

/** Builds the exact headless Tirion command line (see docs/DECISIONS_LOG.md for the flags). */
export function tirionArgs(task: BuildTask, promptFile: string, route?: ModelRoute): string[] {
  const args = [
    '--cd',
    task.worktree,
    '--prompt',
    `@${promptFile}`,
    // unattended: Tirion's sandbox still applies; each ask is allowed once and nothing is saved
    '--prompt-permission-mode',
    'auto-approve-ask',
    // contenders may need to install their library; network is limited to the npm registry
    NETWORK_ALLOW,
    '--timeout',
    String(task.timeoutSec),
    '--format',
    'result-json',
  ];
  if (task.answerOnly) args.push('--deny-tool', '*');
  if (route) args.push('--build-provider-profile', route.profile, '--build-base-model', route.model);
  return args;
}

interface ResultJson {
  final_text?: unknown;
  session_id?: unknown;
  outcome?: { status?: unknown };
  tools?: { calls?: unknown };
  usage?: { turn?: { input_tokens?: unknown; output_tokens?: unknown; estimated_usd_micros?: unknown } };
}

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** Parses `tirion --format result-json` output. Unparseable output yields an "unparsed" outcome. */
export function parseResultJson(stdout: string): Omit<BuildResult, 'exitCode' | 'timedOut' | 'durationMs' | 'model' | 'stdoutPath' | 'stderrPath'> {
  const start = stdout.indexOf('{');
  if (start < 0) return { outcome: 'unparsed', finalText: '' };
  let parsed: ResultJson;
  try {
    parsed = JSON.parse(stdout.slice(start)) as ResultJson;
  } catch {
    return { outcome: 'unparsed', finalText: '' };
  }
  const micros = num(parsed.usage?.turn?.estimated_usd_micros);
  const result: ReturnType<typeof parseResultJson> = {
    outcome: str(parsed.outcome?.status) ?? 'unknown',
    finalText: str(parsed.final_text) ?? '',
  };
  const sessionId = str(parsed.session_id);
  if (sessionId !== undefined) result.sessionId = sessionId;
  const inputTokens = num(parsed.usage?.turn?.input_tokens);
  if (inputTokens !== undefined) result.inputTokens = inputTokens;
  const outputTokens = num(parsed.usage?.turn?.output_tokens);
  if (outputTokens !== undefined) result.outputTokens = outputTokens;
  if (micros !== undefined) result.costUsd = micros / 1e6;
  const calls = num(parsed.tools?.calls);
  if (calls !== undefined) result.toolCalls = calls;
  return result;
}

/** Runs Tirion headless in a worktree. Agents never write code themselves; they call this. */
export class TirionAgent implements CodingAgent {
  private routeIndex = 0;

  constructor(private readonly opts: TirionAgentOptions) {}

  /** The route currently in use ("default" when Tirion's configured model is used). */
  currentRoute(): ModelRoute | undefined {
    return this.opts.routes?.[this.routeIndex];
  }

  async build(task: BuildTask): Promise<BuildResult> {
    await mkdir(task.logDir, { recursive: true });
    const promptFile = join(task.logDir, `prompt-${task.attempt}.md`);
    await writeFile(promptFile, task.prompt, 'utf8');
    for (;;) {
      const result = await this.runOnce(task, promptFile);
      const routes = this.opts.routes ?? [];
      const refused = isProviderRefusal(result.build.exitCode, result.stderrText);
      if (!refused || this.routeIndex >= routes.length - 1) return result.build;
      this.routeIndex += 1; // the provider refused: move to the next model for this and later builds
    }
  }

  private async runOnce(task: BuildTask, promptFile: string): Promise<{ build: BuildResult; stderrText: string }> {
    const now = this.opts.now ?? Date.now;
    const route = this.currentRoute();
    const tag = route ? `${route.profile}-${route.model.replace(/[^\w.-]+/g, '_')}` : 'default';
    const stdoutPath = join(task.logDir, `tirion-${task.attempt}-${tag}.json`);
    const stderrPath = join(task.logDir, `tirion-${task.attempt}-${tag}.err.txt`);
    const started = now();
    const res = await this.opts.exec(this.opts.bin, tirionArgs(task, promptFile, route), {
      cwd: task.worktree,
      timeoutMs: (task.timeoutSec + HARD_KILL_GRACE_SEC) * 1000,
      ...(this.opts.env ? { env: this.opts.env } : {}),
    });
    await writeFile(stdoutPath, res.stdout, 'utf8');
    await writeFile(stderrPath, res.stderr, 'utf8');
    const build: BuildResult = {
      ...parseResultJson(res.stdout),
      exitCode: res.code,
      timedOut: res.timedOut || res.code === 143,
      durationMs: now() - started,
      model: route ? `${route.profile}/${route.model}` : 'default',
      stdoutPath,
      stderrPath,
    };
    const error = agentError(res.code, res.stderr);
    if (error) build.error = error;
    return { build, stderrText: res.stderr };
  }
}
