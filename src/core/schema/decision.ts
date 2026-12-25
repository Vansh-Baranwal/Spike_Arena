import * as z from 'zod';
import { DecisionError } from './errors.js';
import { parse as parseYaml } from 'yaml';

// Zod schemas for the decision file structure
const CriteriaSchema = z.object({
  metric: z.string().min(1),
  weight: z.number().int().positive(),
  direction: z.enum(['lower', 'higher']),
});

/** npm package with an optional version or tag. No spaces, URLs or leading dashes: it becomes an npm argument. */
const PACKAGE_SPEC = /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*(?:@[\w.^~][\w.^~-]*)?$/i;

const ContenderSchema = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Contender id must be kebab-case'),
  brief: z.string().min(1),
  packages: z.array(z.string().regex(PACKAGE_SPEC, 'packages entries must look like name or name@version')).optional(),
  baseline: z.boolean().optional(),
});

const BenchmarkSchema = z.object({
  scenarios: z.array(z.string().min(1)).min(1),
  warmup_runs: z.number().int().nonnegative(),
  min_runs: z.number().int().positive(),
  max_runs: z.number().int().positive(),
  target_ci_width_pct: z.number().positive(),
  interleave: z.boolean(),
});

const BudgetsSchema = z.object({
  tirion_max_attempts: z.number().int().positive(),
  tirion_max_turns: z.number().int().positive(),
  build_timeout_min: z.number().int().positive(),
});

const DecisionRuleSchema = z.object({
  min_score_margin: z.number().int().nonnegative(),
});

const TargetSchema = z.object({
  repo: z.string().min(1),
  base_ref: z.string().min(1),
  interface: z.string().min(1),
  contract_tests: z.string().min(1),
  project: z.object({ path: z.string().min(1), target: z.string().min(1), types: z.boolean(), tests: z.boolean() }).optional(),
});

const DecisionFileSchema = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Decision id must be kebab-case'),
  question: z.string().min(1),
  target: TargetSchema,
  contenders: z.array(ContenderSchema).min(1).max(8),
  benchmark: BenchmarkSchema,
  criteria: z.array(CriteriaSchema).min(1),
  budgets: BudgetsSchema,
  decision_rule: DecisionRuleSchema,
});

// Type inferred from the schema
export type DecisionFile = z.infer<typeof DecisionFileSchema>;

// Interpolated decision type (after env var substitution)
export interface Decision {
  id: string;
  question: string;
  target: {
    repo: string;
    base_ref: string;
    interface: string;
    contract_tests: string;
    /** Set when the contest is about a folder on this computer instead of the sample repository. */
    project?: {
      path: string;
      /** The folder or file the options may change. */
      target: string;
      /** The project's own type check and tests passed before the contest, so every option has to pass them too. */
      types: boolean;
      tests: boolean;
    };
  };
  contenders: Array<{
    id: string;
    brief: string;
    /** npm packages the option needs; installed for the coding agent before it starts. */
    packages?: string[];
    /** The code as it is now: it races, but nobody builds it. */
    baseline?: boolean;
  }>;
  benchmark: {
    scenarios: string[];
    warmup_runs: number;
    min_runs: number;
    max_runs: number;
    target_ci_width_pct: number;
    interleave: boolean;
  };
  criteria: Array<{ metric: string; weight: number; direction: 'lower' | 'higher' }>;
  budgets: {
    tirion_max_attempts: number;
    tirion_max_turns: number;
    build_timeout_min: number;
  };
  decision_rule: {
    min_score_margin: number;
  };
}

/**
 * Interpolates ${VAR} references in the YAML text from the provided env object.
 * Throws DecisionError if any referenced variable is missing.
 */
function interpolateEnv(yamlText: string, env: Record<string, string | undefined>): string {
  const missingVars: string[] = [];
  
  const result = yamlText.replace(/\$\{([A-Z_][A-Z0-9_]*)\}/g, (match, varName) => {
    const value = env[varName];
    if (value === undefined) {
      missingVars.push(varName);
      return match; // Keep the placeholder for now, error will be thrown
    }
    return value;
  });
  
  if (missingVars.length > 0) {
    throw new DecisionError([
      `env: missing required environment variable(s): ${missingVars.join(', ')}`,
    ]);
  }
  
  return result;
}

/**
 * Validates the decision file and returns a Decision object.
 * Performs all validation rules:
 * - id is kebab-case
 * - 1-8 contenders with unique kebab-case ids
 * - criteria weights are positive and sum to 100
 * - direction is "lower" or "higher"
 * - benchmark min_runs <= max_runs
 * - budgets are positive integers
 */
export function parseDecision(yamlText: string, env: Record<string, string | undefined>): Decision {
  const errors: string[] = [];
  
  // Step 1: Interpolate environment variables
  let interpolatedYaml: string;
  try {
    interpolatedYaml = interpolateEnv(yamlText, env);
  } catch (e) {
    if (e instanceof DecisionError) {
      throw e;
    }
    throw new DecisionError([`env: ${e instanceof Error ? e.message : String(e)}`]);
  }
  
  // Step 2: Parse YAML
  let parsed: unknown;
  try {
    parsed = parseYaml(interpolatedYaml);
  } catch (e) {
    throw new DecisionError([`yaml: ${e instanceof Error ? e.message : String(e)}`]);
  }
  
  // Step 3: Validate with Zod
  const zodResult = DecisionFileSchema.safeParse(parsed);
  if (!zodResult.success) {
    for (const issue of zodResult.error.issues) {
      const path = issue.path.join('.') || 'root';
      errors.push(`${path}: ${issue.message}`);
    }
  }
  
  // Continue to collect semantic validation errors even if Zod failed
  // (only if we have valid parsed data)
  let data = zodResult.data;
  if (data) {
    // Step 4: Additional semantic validations
    
    // Check unique contender ids
    const contenderIds = data.contenders.map((c: { id: string }) => c.id);
    const uniqueContenderIds = new Set(contenderIds);
    if (uniqueContenderIds.size !== contenderIds.length) {
      errors.push('contenders: duplicate contender ids found');
    }
    
    // Check criteria weights sum to 100
    const weightSum = data.criteria.reduce((sum: number, c: { weight: number }) => sum + c.weight, 0);
    if (weightSum !== 100) {
      errors.push(`criteria: weights must sum to 100, got ${weightSum}`);
    }
    
    // Check benchmark min_runs <= max_runs
    if (data.benchmark.min_runs > data.benchmark.max_runs) {
      errors.push('benchmark: min_runs must be <= max_runs');
    }
    
    // Check unique metric names in criteria
    const metrics = data.criteria.map((c: { metric: string }) => c.metric);
    const uniqueMetrics = new Set(metrics);
    if (uniqueMetrics.size !== metrics.length) {
      errors.push('criteria: duplicate metric names found');
    }
  }
  
  if (errors.length > 0) {
    throw new DecisionError(errors);
  }
  
  data = zodResult.data!;
  
  // Return the validated Decision object
  return data as Decision;
}