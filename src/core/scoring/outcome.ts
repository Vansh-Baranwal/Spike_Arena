/** What one attempt tells us. Works on live build entries and on saved evidence. */
export interface AttemptFacts {
  exitCode: number;
  timedOut: boolean;
  failure?: string;
  /** Check name -> did it pass. */
  checks: Record<string, boolean>;
}

/**
 * - qualified: every check passed
 * - failed: the coding agent finished an implementation and that implementation failed a check
 * - unfinished: there was never a finished implementation to judge (timeout, crash, untouched file)
 * - environment: our own tooling failed (package install, pull request, SonarQube)
 */
export type AttemptOutcome = 'qualified' | 'failed' | 'unfinished' | 'environment';

export function attemptOutcome(a: AttemptFacts): AttemptOutcome {
  if (!a.failure) return 'qualified';
  if (a.checks.dependencies === false || a.checks.publish === false) return 'environment';
  // it passed the visible tests, so it was complete enough to judge even if the agent stopped early
  if (a.checks.contract) return 'failed';
  if (a.checks.changed === false || a.timedOut || a.exitCode !== 0) return 'unfinished';
  return 'failed';
}

/**
 * True when an option that did not qualify was never really tested: no attempt produced a finished
 * implementation. That says something about the agent or the setup, and nothing about the option.
 */
export function neverTested(attempts: readonly AttemptFacts[]): boolean {
  return attempts.every((a) => {
    const outcome = attemptOutcome(a);
    return outcome === 'unfinished' || outcome === 'environment';
  });
}
