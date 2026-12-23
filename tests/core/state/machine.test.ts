import { describe, it, expect } from 'vitest';
import {
  transitionDecision,
  transitionContender,
  isTerminal,
  isTerminalDecisionState,
  isTerminalContenderState,
  idempotencyKey,
  IllegalTransitionError,
} from '../../../src/core/state/machine.js';

describe('Decision state machine', () => {
  it('QUEUED -> REFEREE_READY on REFEREE_COMPLETE', () => {
    const next = transitionDecision('QUEUED', { type: 'REFEREE_COMPLETE' });
    expect(next).toBe('REFEREE_READY');
  });

  it('REFEREE_READY -> CONTENDERS_DONE on ALL_CONTENDERS_DONE', () => {
    const next = transitionDecision('REFEREE_READY', { type: 'ALL_CONTENDERS_DONE' });
    expect(next).toBe('CONTENDERS_DONE');
  });

  it('CONTENDERS_DONE -> JUDGED on JUDGE_COMPLETE', () => {
    const next = transitionDecision('CONTENDERS_DONE', { type: 'JUDGE_COMPLETE' });
    expect(next).toBe('JUDGED');
  });

  it('JUDGED -> ADR_WRITTEN on ADR_COMPLETE', () => {
    const next = transitionDecision('JUDGED', { type: 'ADR_COMPLETE' });
    expect(next).toBe('ADR_WRITTEN');
  });

  it('ADR_WRITTEN -> REPORTED on REPORT_COMPLETE', () => {
    const next = transitionDecision('ADR_WRITTEN', { type: 'REPORT_COMPLETE' });
    expect(next).toBe('REPORTED');
  });

  it('throws IllegalTransitionError for invalid transition', () => {
    expect(() => transitionDecision('QUEUED', { type: 'JUDGE_COMPLETE' })).toThrow(IllegalTransitionError);
  });

  it('throws IllegalTransitionError from terminal state', () => {
    expect(() => transitionDecision('REPORTED', { type: 'REFEREE_COMPLETE' })).toThrow(IllegalTransitionError);
  });
});

describe('Contender state machine', () => {
  const budget = { tirion_max_attempts: 3 };

  it('QUEUED -> WORKTREE_READY on WORKTREE_READY', () => {
    const next = transitionContender('QUEUED', { type: 'WORKTREE_READY' }, budget);
    expect(next).toBe('WORKTREE_READY');
  });

  it('WORKTREE_READY -> BUILDING on BUILD_START', () => {
    const next = transitionContender('WORKTREE_READY', { type: 'BUILD_START', attempt: 1 }, budget);
    expect(next).toBe('BUILDING');
  });

  it('BUILDING -> BUILT on BUILD_SUCCESS', () => {
    const next = transitionContender('BUILDING', { type: 'BUILD_SUCCESS' }, budget);
    expect(next).toBe('BUILT');
  });

  it('BUILDING -> WORKTREE_READY on BUILD_FAILED with attempts remaining', () => {
    const next = transitionContender('BUILDING', { type: 'BUILD_FAILED', attempt: 1, error: 'failed' }, budget);
    expect(next).toBe('WORKTREE_READY');
  });

  it('BUILDING -> DISQUALIFIED on BUILD_FAILED with no attempts remaining', () => {
    const next = transitionContender('BUILDING', { type: 'BUILD_FAILED', attempt: 3, error: 'failed' }, budget);
    expect(next).toBe('DISQUALIFIED');
  });

  it('BUILT -> CONTRACT_PASSED on CONTRACT_PASSED', () => {
    const next = transitionContender('BUILT', { type: 'CONTRACT_PASSED' }, budget);
    expect(next).toBe('CONTRACT_PASSED');
  });

  it('BUILT -> WORKTREE_READY on CONTRACT_FAILED with attempts remaining', () => {
    const next = transitionContender('BUILT', { type: 'CONTRACT_FAILED', attempt: 1, error: 'failed' }, budget);
    expect(next).toBe('WORKTREE_READY');
  });

  it('BUILT -> DISQUALIFIED on CONTRACT_FAILED with no attempts remaining', () => {
    const next = transitionContender('BUILT', { type: 'CONTRACT_FAILED', attempt: 3, error: 'failed' }, budget);
    expect(next).toBe('DISQUALIFIED');
  });

  it('CONTRACT_PASSED -> GATE_PASSED on GATE_PASSED', () => {
    const next = transitionContender('CONTRACT_PASSED', { type: 'GATE_PASSED' }, budget);
    expect(next).toBe('GATE_PASSED');
  });

  it('CONTRACT_PASSED -> WORKTREE_READY on GATE_FAILED with attempts remaining', () => {
    const next = transitionContender('CONTRACT_PASSED', { type: 'GATE_FAILED', attempt: 1, error: 'failed' }, budget);
    expect(next).toBe('WORKTREE_READY');
  });

  it('CONTRACT_PASSED -> DISQUALIFIED on GATE_FAILED with no attempts remaining', () => {
    const next = transitionContender('CONTRACT_PASSED', { type: 'GATE_FAILED', attempt: 3, error: 'failed' }, budget);
    expect(next).toBe('DISQUALIFIED');
  });

  it('GATE_PASSED -> BENCHMARKING on BENCHMARK_START', () => {
    const next = transitionContender('GATE_PASSED', { type: 'BENCHMARK_START', batch: 1 }, budget);
    expect(next).toBe('BENCHMARKING');
  });

  it('BENCHMARKING -> BENCHMARKING on BENCHMARK_BATCH_DONE', () => {
    const next = transitionContender('BENCHMARKING', { type: 'BENCHMARK_BATCH_DONE', batch: 1 }, budget);
    expect(next).toBe('BENCHMARKING');
  });

  it('BENCHMARKING -> DONE on BENCHMARK_COMPLETE', () => {
    const next = transitionContender('BENCHMARKING', { type: 'BENCHMARK_COMPLETE' }, budget);
    expect(next).toBe('DONE');
  });

  it('throws IllegalTransitionError for invalid transition', () => {
    expect(() => transitionContender('QUEUED', { type: 'BUILD_START', attempt: 1 }, budget)).toThrow(IllegalTransitionError);
  });

  it('throws IllegalTransitionError from terminal state DONE', () => {
    expect(() => transitionContender('DONE', { type: 'BENCHMARK_START', batch: 1 }, budget)).toThrow(IllegalTransitionError);
  });

  it('throws IllegalTransitionError from terminal state DISQUALIFIED', () => {
    expect(() => transitionContender('DISQUALIFIED', { type: 'WORKTREE_READY' }, budget)).toThrow(IllegalTransitionError);
  });
});

describe('isTerminal', () => {
  it('returns true for REPORTED', () => {
    expect(isTerminal('REPORTED')).toBe(true);
  });

  it('returns true for DONE', () => {
    expect(isTerminal('DONE')).toBe(true);
  });

  it('returns true for DISQUALIFIED', () => {
    expect(isTerminal('DISQUALIFIED')).toBe(true);
  });

  it('returns false for non-terminal states', () => {
    expect(isTerminal('QUEUED')).toBe(false);
    expect(isTerminal('REFEREE_READY')).toBe(false);
    expect(isTerminal('BUILDING')).toBe(false);
    expect(isTerminal('BENCHMARKING')).toBe(false);
  });
});

describe('isTerminalDecisionState', () => {
  it('returns true only for REPORTED', () => {
    expect(isTerminalDecisionState('REPORTED')).toBe(true);
    expect(isTerminalDecisionState('ADR_WRITTEN')).toBe(false);
    expect(isTerminalDecisionState('QUEUED')).toBe(false);
  });
});

describe('isTerminalContenderState', () => {
  it('returns true for DONE and DISQUALIFIED', () => {
    expect(isTerminalContenderState('DONE')).toBe(true);
    expect(isTerminalContenderState('DISQUALIFIED')).toBe(true);
  });

  it('returns false for non-terminal states', () => {
    expect(isTerminalContenderState('QUEUED')).toBe(false);
    expect(isTerminalContenderState('BUILDING')).toBe(false);
    expect(isTerminalContenderState('BENCHMARKING')).toBe(false);
  });
});

describe('idempotencyKey', () => {
  it('generates correct format', () => {
    const key = idempotencyKey('validation', 'zod', 'BUILDING', 1);
    expect(key).toBe('validation/zod/BUILDING/1');
  });

  it('handles different phases and attempts', () => {
    expect(idempotencyKey('cache', 'lru', 'BENCHMARKING', 3)).toBe('cache/lru/BENCHMARKING/3');
  });
});