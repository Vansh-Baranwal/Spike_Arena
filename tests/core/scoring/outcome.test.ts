import { describe, expect, it } from 'vitest';
import { attemptOutcome, neverTested, type AttemptFacts } from '../../../src/core/scoring/outcome.js';

const facts = (over: Partial<AttemptFacts> = {}): AttemptFacts => ({ exitCode: 0, timedOut: false, failure: 'boom', checks: { changed: true }, ...over });

describe('attemptOutcome', () => {
  it('separates the option, the agent and the environment', () => {
    expect(attemptOutcome({ exitCode: 143, timedOut: true, checks: {} })).toBe('qualified'); // timed out late, but every check passed
    expect(attemptOutcome(facts({ checks: { contract: false } }))).toBe('failed');
    expect(attemptOutcome(facts({ timedOut: true, exitCode: 143, checks: { typecheck: false } }))).toBe('unfinished');
    expect(attemptOutcome(facts({ exitCode: 1, checks: { contract: false } }))).toBe('unfinished');
    expect(attemptOutcome(facts({ checks: { changed: false } }))).toBe('unfinished');
    expect(attemptOutcome(facts({ checks: { dependencies: false } }))).toBe('environment');
    expect(attemptOutcome(facts({ checks: { contract: true, holdout: true, publish: false } }))).toBe('environment');
  });

  it('judges a build that passed the visible tests on its merits, even if the agent stopped early', () => {
    expect(attemptOutcome(facts({ exitCode: 1, checks: { contract: true, holdout: false } }))).toBe('failed');
    expect(attemptOutcome(facts({ timedOut: true, exitCode: 143, checks: { contract: true, holdout: true, gate: false } }))).toBe('failed');
  });

  it('calls an option untested only when no attempt was ever judged', () => {
    const timeout = facts({ timedOut: true });
    expect(neverTested([timeout, timeout])).toBe(true);
    expect(neverTested([timeout, facts({ checks: { contract: false } })])).toBe(false);
  });
});
