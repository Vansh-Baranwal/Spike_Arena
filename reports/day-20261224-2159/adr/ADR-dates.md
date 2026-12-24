# ADR-001: Which approach should format and parse dates in the reporting module?

- Status: Open
- Date: 2026-12-24
- Verdict: TOO CLOSE TO CALL
- Evidence: reports/day-20261224-2159/dates/evidence.json (run day-20261224-2159)

## Context

Every option was implemented by Tirion behind the same interface (seam `dates`) in https://github.com/Vansh-Baranwal/arena-target-sample, checked against the same 2 visible contract-test file(s) and 1 hidden holdout file(s) (frozen, sha a88b5540347a), required to pass the SonarQube quality gate on its own pull request, then benchmarked with interleaved runs.

## Options

- **dayjs-lib**: Implement the interface using the dayjs library. Score 52.4/100. p95 latency (ms) 71.5 [70.7..72.5], bundle (KB) 16.5, heap (MB) 8.27, cognitive complexity 6, Sonar issues 0.
- **date-fns-lib**: Implement the interface using the date-fns library. Score 52.1/100. p95 latency (ms) 13.9 [13.6..14.2], bundle (KB) 27.1, heap (MB) 11.0, cognitive complexity 8, Sonar issues 7.
- **native-intl**: Implement the interface using only built-in Intl and Date, no dependencies. Score 47.5/100. p95 latency (ms) 96.0 [93.8..98.1], bundle (KB) 1.5, heap (MB) 7.67, cognitive complexity 16.0, Sonar issues 7.

## Decision

No option is adopted on this evidence. Top two separated by only 0.28 points (< 8). Choose on the trade-offs below, or re-run with more benchmark runs on p95 latency (ms).

## Consequences

- p95 latency (ms) carried weight 30.0 (lower is better).
- bundle (KB) carried weight 25.0 (lower is better).
- heap (MB) carried weight 10.0 (lower is better).
- cognitive complexity carried weight 15.0 (lower is better).
- Sonar issues carried weight 20.0 (lower is better).

## What this evidence does not show

- Runs on one machine, in one Node version; other hardware can rank options differently.
- Micro-benchmarks in a warm process; cold start, GC pauses over hours and real traffic shapes are not measured.
- Maintainability is judged only by SonarQube measures (issues, cognitive complexity), not by a human review.
- Date scenarios use a fixed set of time zones and patterns; locale coverage and DST edge cases beyond the tests are not measured.
