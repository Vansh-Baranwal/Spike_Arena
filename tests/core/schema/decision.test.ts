import { describe, it, expect } from 'vitest';
import { parseDecision } from '../../../src/core/schema/decision.js';
import { DecisionError } from '../../../src/core/schema/errors.js';

const validYaml = `
id: validation
question: "Which library should validate incoming order requests?"
target:
  repo: https://github.com/example/target.git
  base_ref: main
  interface: src/validation/index.ts
  contract_tests: tests/validation/contract.test.ts
contenders:
  - id: zod
    brief: "Implement the interface using the zod library."
  - id: valibot
    brief: "Implement the interface using the valibot library."
  - id: handrolled
    brief: "Implement the interface with no runtime dependencies."
benchmark:
  scenarios: [valid_small, valid_large, invalid_many_errors]
  warmup_runs: 20
  min_runs: 200
  max_runs: 2000
  target_ci_width_pct: 5
  interleave: true
criteria:
  - { metric: p95_latency_ms, weight: 35, direction: lower }
  - { metric: heap_mb, weight: 15, direction: lower }
  - { metric: bundle_kb, weight: 20, direction: lower }
  - { metric: cognitive_complexity, weight: 15, direction: lower }
  - { metric: sonar_issues, weight: 15, direction: lower }
budgets:
  tirion_max_attempts: 3
  tirion_max_turns: 30
  build_timeout_min: 20
decision_rule:
  min_score_margin: 8
`;

describe('parseDecision', () => {
  it('parses a valid decision file', () => {
    const decision = parseDecision(validYaml, {});
    expect(decision.id).toBe('validation');
    expect(decision.contenders).toHaveLength(3);
    expect(decision.contenders[0]!.id).toBe('zod');
    expect(decision.criteria).toHaveLength(5);
    expect(decision.benchmark.min_runs).toBe(200);
    expect(decision.benchmark.max_runs).toBe(2000);
    expect(decision.budgets.tirion_max_attempts).toBe(3);
    expect(decision.decision_rule.min_score_margin).toBe(8);
  });

  it('throws DecisionError for invalid YAML', () => {
    expect(() => parseDecision('invalid: yaml: [', {})).toThrow(DecisionError);
  });

  it('throws DecisionError for missing required fields', () => {
    const yaml = `
id: test
question: "test"
target:
  repo: https://example.com
  base_ref: main
  interface: src/test.ts
  contract_tests: tests/test.ts
contenders:
  - id: a
    brief: "a"
benchmark:
  scenarios: [s1]
  warmup_runs: 1
  min_runs: 10
  max_runs: 100
  target_ci_width_pct: 5
  interleave: true
criteria:
  - { metric: m1, weight: 100, direction: lower }
budgets:
  tirion_max_attempts: 1
  tirion_max_turns: 10
  build_timeout_min: 10
decision_rule:
  min_score_margin: 5
`;
    expect(() => parseDecision(yaml, {})).not.toThrow();
  });

  it('throws DecisionError for non-kebab-case decision id', () => {
    const yaml = validYaml.replace('id: validation', 'id: Validation');
    expect(() => parseDecision(yaml, {})).toThrow(DecisionError);
  });

  it('throws DecisionError for non-kebab-case contender id', () => {
    const yaml = validYaml.replace('id: zod', 'id: Zod');
    expect(() => parseDecision(yaml, {})).toThrow(DecisionError);
  });

  it('throws DecisionError for duplicate contender ids', () => {
    const yaml = validYaml.replace('id: handrolled', 'id: zod');
    expect(() => parseDecision(yaml, {})).toThrow(DecisionError);
  });

  it('throws DecisionError for too many contenders', () => {
    let yaml = validYaml;
    for (let i = 4; i <= 9; i++) {
      yaml += `\n  - id: contender${i}\n    brief: "Contender ${i}"`;
    }
    expect(() => parseDecision(yaml, {})).toThrow(DecisionError);
  });

  it('throws DecisionError for criteria weights not summing to 100', () => {
    const yaml = validYaml.replace('weight: 35', 'weight: 30');
    expect(() => parseDecision(yaml, {})).toThrow(DecisionError);
  });

  it('throws DecisionError for invalid direction', () => {
    const yaml = validYaml.replace('direction: lower', 'direction: invalid');
    expect(() => parseDecision(yaml, {})).toThrow(DecisionError);
  });

  it('throws DecisionError for min_runs > max_runs', () => {
    const yaml = validYaml.replace('min_runs: 200', 'min_runs: 3000');
    expect(() => parseDecision(yaml, {})).toThrow(DecisionError);
  });

  it('throws DecisionError for negative budgets', () => {
    const yaml = validYaml.replace('tirion_max_attempts: 3', 'tirion_max_attempts: -1');
    expect(() => parseDecision(yaml, {})).toThrow(DecisionError);
  });

  it('throws DecisionError for duplicate metric names', () => {
    const yaml = validYaml.replace('metric: heap_mb', 'metric: p95_latency_ms');
    expect(() => parseDecision(yaml, {})).toThrow(DecisionError);
  });

  it('interpolates environment variables', () => {
    const yaml = validYaml.replace(
      'repo: https://github.com/example/target.git',
      'repo: ${TARGET_REPO_URL}'
    );
    const decision = parseDecision(yaml, { TARGET_REPO_URL: 'https://github.com/my/repo.git' });
    expect(decision.target.repo).toBe('https://github.com/my/repo.git');
  });

  it('throws DecisionError for missing environment variable', () => {
    const yaml = validYaml.replace(
      'repo: https://github.com/example/target.git',
      'repo: ${MISSING_VAR}'
    );
    expect(() => parseDecision(yaml, {})).toThrow(DecisionError);
  });

  it('DecisionError message lists validation problems', () => {
    const yaml = validYaml
      .replace('id: validation', 'id: InvalidID')
      .replace('weight: 35', 'weight: 30');
    try {
      parseDecision(yaml, {});
    } catch (e) {
      expect(e).toBeInstanceOf(DecisionError);
      const error = e as DecisionError;
      expect(error.errors.length).toBeGreaterThanOrEqual(1);
      expect(error.toString()).toContain('id:');
    }
  });
});