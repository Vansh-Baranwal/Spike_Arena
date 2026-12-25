import { existsSync } from 'node:fs';
import { join } from 'node:path';
import parser from '@typescript-eslint/parser';
import { ESLint, type Linter } from 'eslint';
import sonarjs from 'eslint-plugin-sonarjs';
import type { GateIssue, GateResult } from './types.js';

export interface RulesReport {
  issues: GateIssue[];
  /** Sum over all functions of the inspected files. */
  cognitiveComplexity: number;
}

/** Inspects source files that are not on SonarQube Cloud. */
export interface CodeRules {
  inspect(root: string, files: readonly string[]): Promise<RulesReport>;
}

const COMPLEXITY = 'sonarjs/cognitive-complexity';
/** Sonar's own limit per function. */
const COMPLEXITY_LIMIT = 15;

const { rules: recommended } = (sonarjs as unknown as { configs: { recommended: { rules: Linter.RulesRecord } } }).configs.recommended;

const config: Linter.Config = {
  files: ['**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}'],
  plugins: { sonarjs: sonarjs as unknown as NonNullable<Linter.Config['plugins']>[string] },
  languageOptions: { parser: parser as unknown as Linter.Parser, parserOptions: { ecmaFeatures: { jsx: true } } },
  // an option may not switch rules off for itself
  linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'off' },
  // limit 0 makes the rule report every function, so its number can be added up
  rules: { ...recommended, [COMPLEXITY]: ['error', 0] },
};

/** Sonar's published rules for TypeScript and JavaScript, run on this computer. Nothing is uploaded. */
export class LocalSonarRules implements CodeRules {
  async inspect(root: string, files: readonly string[]): Promise<RulesReport> {
    const present = files.map((f) => join(root, f)).filter((f) => existsSync(f));
    const report: RulesReport = { issues: [], cognitiveComplexity: 0 };
    if (present.length === 0) return report;
    const eslint = new ESLint({ cwd: root, overrideConfigFile: true, overrideConfig: [config], ignore: false });
    for (const result of await eslint.lintFiles(present)) {
      const file = result.filePath.slice(root.length + 1).replace(/\\/g, '/');
      for (const m of result.messages) {
        const rule = m.ruleId ?? 'syntax';
        if (rule === COMPLEXITY) {
          const value = Number(/from (\d+) to/.exec(m.message)?.[1] ?? 0);
          report.cognitiveComplexity += value;
          if (value <= COMPLEXITY_LIMIT) continue;
        }
        const message = rule === COMPLEXITY ? m.message.replace('to the 0 allowed', `to the ${COMPLEXITY_LIMIT} allowed`) : m.message;
        report.issues.push({ rule, severity: m.severity === 2 ? 'ERROR' : 'WARN', message, file, line: m.line });
      }
    }
    return report;
  }
}

/** Issues that were not there before. Files and lines may move, so only the rule and its message count. */
export function newIssues(before: readonly GateIssue[], after: readonly GateIssue[]): GateIssue[] {
  const known = new Map<string, number>();
  const key = (i: GateIssue): string => `${i.rule} ${i.message}`;
  for (const i of before) known.set(key(i), (known.get(key(i)) ?? 0) + 1);
  return after.filter((i) => {
    const left = known.get(key(i)) ?? 0;
    known.set(key(i), left - 1);
    return left <= 0;
  });
}

/** The gate asks what "Sonar way" asks first: no new issues. The result still counts every issue, old ones too. */
export function rulesGate(before: RulesReport, after: RulesReport): { gate: GateResult; fresh: GateIssue[] } {
  const fresh = newIssues(before.issues, after.issues);
  const status = fresh.length === 0 ? 'OK' : 'ERROR';
  const gate: GateResult = {
    passed: fresh.length === 0,
    status,
    conditions: [{ metric: 'new_violations', status, actual: String(fresh.length), threshold: '0' }],
    issues: after.issues,
    cognitiveComplexity: after.cognitiveComplexity,
    rawRef: "Sonar's rules (eslint-plugin-sonarjs), run on this computer",
  };
  return { gate, fresh };
}
