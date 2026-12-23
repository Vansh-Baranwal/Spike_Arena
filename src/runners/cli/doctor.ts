import { statfs } from 'node:fs/promises';
import type { ExecFn } from '../../adapters/process.js';
import type { ArenaConfig } from '../arena.js';

export interface DoctorCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export function nodeVersionOk(version: string, min = [22, 18]): boolean {
  const [maj = 0, minor = 0] = version.replace(/^v/, '').split('.').map(Number);
  const [wantMaj = 0, wantMin = 0] = min;
  return maj > wantMaj || (maj === wantMaj && minor >= wantMin);
}

async function tool(exec: ExecFn, name: string, cmd: string, args: string[]): Promise<DoctorCheck> {
  const res = await exec(cmd, args, { cwd: process.cwd(), timeoutMs: 60_000 });
  const first = `${res.stdout}${res.stderr}`.trim().split(/\r?\n/)[0] ?? '';
  return { name, ok: res.code === 0, detail: res.code === 0 ? first : `not working (exit ${res.code}) ${first}` };
}

/** Checks everything a run needs. Never prints secret values, only whether they are set. */
export async function doctor(cfg: ArenaConfig, exec: ExecFn): Promise<DoctorCheck[]> {
  const checks: DoctorCheck[] = [
    { name: 'node', ok: nodeVersionOk(process.version), detail: `${process.version} (need >= 22.18)` },
    await tool(exec, 'git', 'git', ['--version']),
    await tool(exec, 'gh', 'gh', ['auth', 'status']),
    await tool(exec, 'tirion', cfg.tirionBin, ['--version']),
    { name: 'SONAR_TOKEN', ok: cfg.sonar.token.length > 0, detail: cfg.sonar.token ? 'set' : 'missing' },
    { name: 'SONAR_PROJECT_KEY_TARGET', ok: cfg.sonar.projectKey.length > 0, detail: cfg.sonar.projectKey || 'missing' },
    { name: 'tirion routes', ok: true, detail: cfg.routes.length ? cfg.routes.map((r) => `${r.profile}/${r.model}`).join(' -> ') : "Tirion's configured model" },
  ];
  if (cfg.targetRepoUrl) checks.push(await tool(exec, 'target repo', 'git', ['ls-remote', '--heads', cfg.targetRepoUrl]));
  else checks.push({ name: 'target repo', ok: false, detail: 'TARGET_REPO_URL missing' });
  try {
    const s = await statfs(cfg.root);
    const freeGb = (s.bavail * s.bsize) / 1024 ** 3;
    checks.push({ name: 'disk', ok: freeGb > 2, detail: `${freeGb.toFixed(1)} GB free` });
  } catch {
    checks.push({ name: 'disk', ok: true, detail: 'unknown' });
  }
  return checks;
}
