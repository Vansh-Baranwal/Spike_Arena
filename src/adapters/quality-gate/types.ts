export interface GateRef {
  pullRequest: string;
  commitSha: string;
  /** Repo-relative file whose cognitive complexity is reported (the contender's implementation). */
  measureFile?: string;
}

export interface GateCondition {
  metric: string;
  status: string;
  actual?: string;
  threshold?: string;
}

export interface GateIssue {
  rule: string;
  severity: string;
  message: string;
  file?: string;
  line?: number;
}

export interface GateResult {
  passed: boolean;
  status: 'OK' | 'ERROR' | 'NONE';
  conditions: GateCondition[];
  issues: GateIssue[];
  /** Cognitive complexity of `measureFile`, when SonarQube reported it. */
  cognitiveComplexity?: number;
  /** Link or explanation a human can follow to the raw evidence. */
  rawRef: string;
}

export interface QualityGate {
  check(ref: GateRef): Promise<GateResult>;
}

/** Renders failed conditions and issues as feedback for the coding agent's next attempt. */
export function gateFeedback(result: GateResult): string {
  const lines = [`SonarQube quality gate: ${result.status}.`];
  for (const c of result.conditions.filter((x) => x.status !== 'OK')) {
    lines.push(`- condition ${c.metric} is ${c.actual ?? '?'} (threshold ${c.threshold ?? '?'})`);
  }
  for (const i of result.issues) {
    lines.push(`- ${i.severity} ${i.rule} at ${i.file ?? '?'}:${i.line ?? '?'}: ${i.message}`);
  }
  if (result.status === 'NONE') lines.push(`- no analysis result: ${result.rawRef}`);
  return lines.join('\n');
}
