/**
 * Decision-level states.
 */
export type DecisionState =
  | 'QUEUED'
  | 'REFEREE_READY'
  | 'CONTENDERS_DONE'
  | 'JUDGED'
  | 'ADR_WRITTEN'
  | 'REPORTED';

/**
 * Contender-level states.
 */
export type ContenderState =
  | 'QUEUED'
  | 'WORKTREE_READY'
  | 'BUILDING'
  | 'BUILT'
  | 'CONTRACT_PASSED'
  | 'GATE_PASSED'
  | 'BENCHMARKING'
  | 'DONE'
  | 'DISQUALIFIED';

/**
 * Decision-level events.
 */
export type DecisionEvent =
  | { type: 'REFEREE_COMPLETE' }
  | { type: 'ALL_CONTENDERS_DONE' }
  | { type: 'JUDGE_COMPLETE' }
  | { type: 'ADR_COMPLETE' }
  | { type: 'REPORT_COMPLETE' };

/**
 * Contender-level events.
 */
export type ContenderEvent =
  | { type: 'WORKTREE_READY' }
  | { type: 'BUILD_START'; attempt: number }
  | { type: 'BUILD_SUCCESS' }
  | { type: 'BUILD_FAILED'; attempt: number; error: string }
  | { type: 'CONTRACT_PASSED' }
  | { type: 'CONTRACT_FAILED'; attempt: number; error: string }
  | { type: 'GATE_PASSED' }
  | { type: 'GATE_FAILED'; attempt: number; error: string }
  | { type: 'BENCHMARK_START'; batch: number }
  | { type: 'BENCHMARK_BATCH_DONE'; batch: number }
  | { type: 'BENCHMARK_COMPLETE' };

/**
 * Error thrown for illegal state transitions.
 */
export class IllegalTransitionError extends Error {
  constructor(
    public readonly fromState: string,
    public readonly event: string,
    message?: string
  ) {
    super(message || `Illegal transition from ${fromState} with event ${event}`);
    this.name = 'IllegalTransitionError';
  }
}

/**
 * Budget configuration for retries.
 */
export interface Budget {
  tirion_max_attempts: number;
}

/**
 * Checks if a decision state is terminal.
 */
export function isTerminalDecisionState(state: DecisionState): boolean {
  return state === 'REPORTED';
}

/**
 * Checks if a contender state is terminal.
 */
export function isTerminalContenderState(state: ContenderState): boolean {
  return state === 'DONE' || state === 'DISQUALIFIED';
}

/**
 * Checks if any state is terminal.
 */
export function isTerminal(state: DecisionState | ContenderState): boolean {
  if (['REPORTED'].includes(state)) return true;
  if (['DONE', 'DISQUALIFIED'].includes(state)) return true;
  return false;
}

/**
 * Decision-level state transition function.
 */
export function transitionDecision(
  state: DecisionState,
  event: DecisionEvent
): DecisionState {
  const transitions: Record<DecisionState, Record<string, DecisionState>> = {
    QUEUED: {
      REFEREE_COMPLETE: 'REFEREE_READY',
    },
    REFEREE_READY: {
      ALL_CONTENDERS_DONE: 'CONTENDERS_DONE',
    },
    CONTENDERS_DONE: {
      JUDGE_COMPLETE: 'JUDGED',
    },
    JUDGED: {
      ADR_COMPLETE: 'ADR_WRITTEN',
    },
    ADR_WRITTEN: {
      REPORT_COMPLETE: 'REPORTED',
    },
    REPORTED: {},
  };
  
  const eventType = event.type;
  const nextState = transitions[state]?.[eventType];
  
  if (nextState === undefined) {
    throw new IllegalTransitionError(state, eventType);
  }
  
  return nextState;
}

/**
 * Contender-level state transition function.
 */
export function transitionContender(
  state: ContenderState,
  event: ContenderEvent,
  budget: Budget
): ContenderState {
  const transitions: Record<ContenderState, Record<string, ContenderState | ((budget: Budget, event: ContenderEvent) => ContenderState)>> = {
    QUEUED: {
      WORKTREE_READY: 'WORKTREE_READY',
    },
    WORKTREE_READY: {
      BUILD_START: 'BUILDING',
    },
    BUILDING: {
      BUILD_SUCCESS: 'BUILT',
      BUILD_FAILED: (budget: Budget, event: ContenderEvent) => {
        const e = event as { type: 'BUILD_FAILED'; attempt: number; error: string };
        if (e.attempt < budget.tirion_max_attempts) {
          return 'WORKTREE_READY'; // Retry
        }
        return 'DISQUALIFIED';
      },
    },
    BUILT: {
      CONTRACT_PASSED: 'CONTRACT_PASSED',
      CONTRACT_FAILED: (budget: Budget, event: ContenderEvent) => {
        const e = event as { type: 'CONTRACT_FAILED'; attempt: number; error: string };
        if (e.attempt < budget.tirion_max_attempts) {
          return 'WORKTREE_READY'; // Retry
        }
        return 'DISQUALIFIED';
      },
    },
    CONTRACT_PASSED: {
      GATE_PASSED: 'GATE_PASSED',
      GATE_FAILED: (budget: Budget, event: ContenderEvent) => {
        const e = event as { type: 'GATE_FAILED'; attempt: number; error: string };
        if (e.attempt < budget.tirion_max_attempts) {
          return 'WORKTREE_READY'; // Retry
        }
        return 'DISQUALIFIED';
      },
    },
    GATE_PASSED: {
      BENCHMARK_START: 'BENCHMARKING',
    },
    BENCHMARKING: {
      BENCHMARK_BATCH_DONE: 'BENCHMARKING',
      BENCHMARK_COMPLETE: 'DONE',
    },
    DONE: {},
    DISQUALIFIED: {},
  };
  
  const eventType = event.type;
  const transition = transitions[state]?.[eventType];
  
  if (transition === undefined) {
    throw new IllegalTransitionError(state, eventType);
  }
  
  if (typeof transition === 'function') {
    return transition(budget, event);
  }
  
  return transition;
}

/**
 * Generates an idempotency key for a unit of work.
 */
export function idempotencyKey(
  decision: string,
  contender: string,
  phase: string,
  attempt: number
): string {
  return `${decision}/${contender}/${phase}/${attempt}`;
}