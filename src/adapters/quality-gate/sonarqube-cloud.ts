import type { FetchFn } from '../process.js';
import type { GateCondition, GateIssue, GateRef, GateResult, QualityGate } from './types.js';

export interface SonarCloudGateOptions {
  token: string;
  projectKey: string;
  organization: string;
  fetch: FetchFn;
  baseUrl?: string;
  pollMs?: number;
  timeoutMs?: number;
  sleep: (ms: number) => Promise<void>;
  now?: () => number;
}

interface PullRequestEntry {
  key?: string;
  analysisDate?: string;
  commit?: { sha?: string };
}

/**
 * Reads the SonarQube Cloud quality gate for a contender's pull request.
 * Mechanism verified on the free plan (docs/DECISIONS_LOG.md): CI analysis of the PR, then the Web API.
 */
export class SonarCloudGate implements QualityGate {
  private readonly base: string;

  constructor(private readonly opts: SonarCloudGateOptions) {
    this.base = opts.baseUrl ?? 'https://sonarcloud.io';
  }

  async check(ref: GateRef): Promise<GateResult> {
    const analysed = await this.waitForAnalysis(ref);
    const prLink = `${this.base}/summary/new_code?id=${encodeURIComponent(this.opts.projectKey)}&pullRequest=${ref.pullRequest}`;
    if (!analysed) {
      return {
        passed: false,
        status: 'NONE',
        conditions: [],
        issues: [],
        rawRef: `no SonarQube analysis for PR ${ref.pullRequest} at commit ${ref.commitSha.slice(0, 12)} within the time limit (${prLink})`,
      };
    }
    const [status, issues, complexity] = await Promise.all([
      this.projectStatus(ref.pullRequest),
      this.issues(ref.pullRequest),
      ref.measureFile ? this.cognitiveComplexity(ref.pullRequest, ref.measureFile) : Promise.resolve(undefined),
    ]);
    const result: GateResult = {
      passed: status.status === 'OK',
      status: status.status,
      conditions: status.conditions,
      issues,
      rawRef: prLink,
    };
    if (complexity !== undefined) result.cognitiveComplexity = complexity;
    return result;
  }

  private async get(path: string): Promise<unknown> {
    const res = await this.opts.fetch(`${this.base}${path}`, { headers: { Authorization: `Bearer ${this.opts.token}` } });
    if (!res.ok) throw new Error(`SonarQube API ${path.split('?')[0]} returned HTTP ${res.status}`);
    return res.json();
  }

  private async waitForAnalysis(ref: GateRef): Promise<boolean> {
    const now = this.opts.now ?? Date.now;
    const deadline = now() + (this.opts.timeoutMs ?? 900_000);
    const key = encodeURIComponent(this.opts.projectKey);
    for (;;) {
      const body = (await this.get(`/api/project_pull_requests/list?project=${key}`)) as { pullRequests?: PullRequestEntry[] };
      const pr = (body.pullRequests ?? []).find((p) => p.key === ref.pullRequest);
      if (pr?.analysisDate && pr.commit?.sha === ref.commitSha) return true;
      if (now() >= deadline) return false;
      await this.opts.sleep(this.opts.pollMs ?? 15_000);
    }
  }

  private async projectStatus(pr: string): Promise<{ status: GateResult['status']; conditions: GateCondition[] }> {
    const body = (await this.get(
      `/api/qualitygates/project_status?projectKey=${encodeURIComponent(this.opts.projectKey)}&pullRequest=${pr}`,
    )) as { projectStatus?: { status?: string; conditions?: Array<Record<string, unknown>> } };
    const raw = body.projectStatus?.status;
    const status: GateResult['status'] = raw === 'OK' ? 'OK' : raw === 'ERROR' ? 'ERROR' : 'NONE';
    const conditions = (body.projectStatus?.conditions ?? []).map((c) => {
      const cond: GateCondition = { metric: String(c.metricKey ?? ''), status: String(c.status ?? '') };
      if (c.actualValue !== undefined) cond.actual = String(c.actualValue);
      if (c.errorThreshold !== undefined) cond.threshold = String(c.errorThreshold);
      return cond;
    });
    return { status, conditions };
  }

  private async issues(pr: string): Promise<GateIssue[]> {
    const body = (await this.get(
      `/api/issues/search?componentKeys=${encodeURIComponent(this.opts.projectKey)}&pullRequest=${pr}&resolved=false&ps=100`,
    )) as { issues?: Array<Record<string, unknown>> };
    return (body.issues ?? []).map((i) => {
      const issue: GateIssue = {
        rule: String(i.rule ?? ''),
        severity: String(i.severity ?? ''),
        message: String(i.message ?? ''),
      };
      const component = typeof i.component === 'string' ? i.component : undefined;
      if (component) issue.file = component.split(':').slice(1).join(':');
      if (typeof i.line === 'number') issue.line = i.line;
      return issue;
    });
  }

  private async cognitiveComplexity(pr: string, file: string): Promise<number | undefined> {
    const component = encodeURIComponent(`${this.opts.projectKey}:${file}`);
    try {
      const body = (await this.get(
        `/api/measures/component?component=${component}&pullRequest=${pr}&metricKeys=cognitive_complexity`,
      )) as { component?: { measures?: Array<{ metric?: string; value?: string }> } };
      const m = body.component?.measures?.find((x) => x.metric === 'cognitive_complexity');
      return m?.value === undefined ? undefined : Number(m.value);
    } catch {
      return undefined; // the file may not be in the analysis; the report says "not measured"
    }
  }
}
