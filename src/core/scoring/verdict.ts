import { normalise } from './normalise.js';

/**
 * Represents a qualified contender with its metrics and optional confidence intervals.
 */
export interface QualifiedContender {
  id: string;
  qualified: true;
  metrics: Record<string, number>;
  ci?: Record<string, { low: number; high: number }>;
}

/**
 * Represents a disqualified contender.
 */
export interface DisqualifiedContender {
  id: string;
  qualified: false;
  disqualifiedReason: string;
  /** No finished implementation was ever judged, so this says nothing about the option itself. */
  untested?: boolean;
  metrics?: Record<string, number>;
  ci?: Record<string, { low: number; high: number }>;
}

export type ContenderInput = QualifiedContender | DisqualifiedContender;

/**
 * Criterion definition from the decision file.
 */
export interface Criterion {
  metric: string;
  weight: number;
  direction: 'lower' | 'higher';
}

/**
 * Input to the verdict function.
 */
export interface VerdictInput {
  criteria: Criterion[];
  contenders: ContenderInput[];
  minScoreMargin: number;
}

/**
 * Score breakdown for a contender.
 */
export interface ScoreBreakdown {
  id: string;
  total: number;
  perMetric: Record<string, number>;
}

/**
 * Verdict result.
 */
export interface VerdictResult {
  /**
   * UNCONTESTED: one option qualified, so there was nothing to compare it with.
   * INCONCLUSIVE: nothing qualified, and at least one option was never actually tested.
   */
  kind: 'WINNER' | 'UNCONTESTED' | 'TOO_CLOSE_TO_CALL' | 'NO_QUALIFIED_OPTION' | 'INCONCLUSIVE';
  winner?: string;
  /** The only qualified option of an UNCONTESTED decision. */
  candidate?: string;
  scores: ScoreBreakdown[];
  reasons: string[];
}

/**
 * Determines the verdict based on scores and confidence intervals.
 */
export function decide(input: VerdictInput): VerdictResult {
  const result = compare(input);
  const untested = input.contenders.filter((c) => !c.qualified && c.untested).map((c) => c.id);
  // the reader must know when the comparison is missing options
  if (untested.length > 0 && result.scores.length > 0) result.reasons.push(`not compared, never built: ${untested.join(', ')}`);
  return result;
}

function compare(input: VerdictInput): VerdictResult {
  const { criteria, contenders, minScoreMargin } = input;
  
  // Separate qualified and disqualified contenders
  const qualified = contenders.filter(c => c.qualified) as QualifiedContender[];
  const disqualified = contenders.filter(c => !c.qualified) as DisqualifiedContender[];
  
  // No qualified contenders
  if (qualified.length === 0) {
    return {
      kind: disqualified.some(d => d.untested) ? 'INCONCLUSIVE' : 'NO_QUALIFIED_OPTION',
      scores: [],
      reasons: disqualified.map(d => `${d.id}: ${d.disqualifiedReason}`),
    };
  }
  
  // Only one qualified contender: nothing to compare it with, so it is not a winner
  if (qualified.length === 1) {
    const contender = qualified[0]!;
    return {
      kind: 'UNCONTESTED',
      candidate: contender.id,
      scores: [],
      reasons: [
        `${contender.id} is the only qualified option, so it was not compared with anything`,
        ...disqualified.map(d => `${d.id}: ${d.disqualifiedReason}`),
      ],
    };
  }
  
  // Multiple qualified contenders - compute normalized scores
  // For each metric, normalize across all qualified contenders
  const metricScores: Record<string, Record<string, number>> = {};
  
  for (const criterion of criteria) {
    const values: Record<string, number> = {};
    for (const contender of qualified) {
      values[contender.id] = contender.metrics[criterion.metric] ?? 0;
    }
    metricScores[criterion.metric] = normalise(values, criterion.direction);
  }
  
  // Compute weighted total scores
  const scoreBreakdowns: ScoreBreakdown[] = qualified.map(contender => {
    const perMetric: Record<string, number> = {};
    let total = 0;
    
    for (const criterion of criteria) {
      const normalized = metricScores[criterion.metric]![contender.id] ?? 0;
      perMetric[criterion.metric] = normalized;
      total += normalized * (criterion.weight / 100);
    }
    
    return {
      id: contender.id,
      total,
      perMetric,
    };
  });
  
  // Sort by total score descending
  scoreBreakdowns.sort((a, b) => b.total - a.total);
  
  const top = scoreBreakdowns[0]!;
  const second = scoreBreakdowns[1]!;
  
  // Check if top leads by at least minScoreMargin
  const scoreDiff = top.total - second.total;
  
  if (scoreDiff >= minScoreMargin) {
    // Find the heaviest-weighted metric
    const heaviest = criteria.reduce((max, c) => c.weight > max.weight ? c : max, criteria[0]!);
    
    // Check if CIs exist for the heaviest metric for both top contenders
    const topContender = qualified.find(c => c.id === top.id);
    const secondContender = qualified.find(c => c.id === second.id);
    
    const topCI = topContender?.ci?.[heaviest.metric];
    const secondCI = secondContender?.ci?.[heaviest.metric];
    
    if (topCI && secondCI) {
      // Check if CIs overlap
      const ciOverlap = !(topCI.high < secondCI.low || secondCI.high < topCI.low);
      
      if (!ciOverlap) {
        return {
          kind: 'WINNER',
          winner: top.id,
          scores: scoreBreakdowns,
          reasons: [
            `${top.id} leads by ${scoreDiff.toFixed(2)} points (≥ ${minScoreMargin})`,
            `CIs on heaviest metric (${heaviest.metric}) do not overlap`,
          ],
        };
      }
    }
    
    // CI missing or overlapping
    return {
      kind: 'TOO_CLOSE_TO_CALL',
      scores: scoreBreakdowns,
      reasons: topCI && secondCI
        ? [
            `${top.id} leads by ${scoreDiff.toFixed(2)} points (≥ ${minScoreMargin})`,
            `But CIs on heaviest metric (${heaviest.metric}) overlap`,
          ]
        : [
            `${top.id} leads by ${scoreDiff.toFixed(2)} points (≥ ${minScoreMargin})`,
            `Missing CI data for heaviest metric (${heaviest.metric})`,
          ],
    };
  }
  
  // Score difference is less than minScoreMargin
  return {
    kind: 'TOO_CLOSE_TO_CALL',
    scores: scoreBreakdowns,
    reasons: [
      `Top two separated by only ${scoreDiff.toFixed(2)} points (< ${minScoreMargin})`,
    ],
  };
}