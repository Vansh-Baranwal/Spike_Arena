import { parseDecision } from './src/core/schema/decision.js';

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

const yaml = validYaml
  .replace('id: validation', 'id: InvalidID')
  .replace('weight: 35', 'weight: 30');

try {
  parseDecision(yaml, {});
} catch (e) {
  console.log('Error:', e);
  console.log('Errors:', e.errors);
}