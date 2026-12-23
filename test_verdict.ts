import { decide } from './src/core/scoring/verdict.js';

const criteria = [
  { metric: 'p95_latency_ms', weight: 35, direction: 'lower' as const },
  { metric: 'heap_mb', weight: 15, direction: 'lower' as const },
  { metric: 'bundle_kb', weight: 20, direction: 'lower' as const },
  { metric: 'cognitive_complexity', weight: 15, direction: 'lower' as const },
  { metric: 'sonar_issues', weight: 15, direction: 'lower' as const },
];

const minScoreMargin = 8;

const contenders = [
  { 
    id: 'a', 
    qualified: true as const, 
    metrics: { p95_latency_ms: 100, heap_mb: 50, bundle_kb: 200, cognitive_complexity: 10, sonar_issues: 0 },
    ci: { p95_latency_ms: { low: 95, high: 105 } }
  },
  { 
    id: 'b', 
    qualified: true as const, 
    metrics: { p95_latency_ms: 110, heap_mb: 55, bundle_kb: 210, cognitive_complexity: 11, sonar_issues: 1 },
    ci: { p95_latency_ms: { low: 105, high: 115 } }
  },
];

const result = decide({ criteria, contenders, minScoreMargin });
console.log('Result:', JSON.stringify(result, null, 2));