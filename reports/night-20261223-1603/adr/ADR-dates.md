# ADR-002: Which approach should format and parse dates in the reporting module?

- Status: Open
- Date: 2026-12-23
- Verdict: NO QUALIFIED OPTION
- Evidence: reports/night-20261223-1603/dates/evidence.json (run night-20261223-1603)

## Context

Every option was implemented by Tirion behind the same interface (seam `dates`) in https://github.com/Vansh-Baranwal/arena-target-sample, checked against the same 2 visible contract-test file(s) and 1 hidden holdout file(s) (frozen, sha 63cec5ca4e31), required to pass the SonarQube quality gate on its own pull request, then benchmarked with interleaved runs.

## Options

- **date-fns-lib**: Implement the interface using the date-fns library. Disqualified: failed build after 3 attempt(s): No changes: src/dates/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface using the date-fns library.)..
- **dayjs-lib**: Implement the interface using the dayjs library. Disqualified: failed build after 3 attempt(s): typecheck failed:.
- **native-intl**: Implement the interface using only built-in Intl and Date, no dependencies. Disqualified: failed build after 3 attempt(s): No changes: src/dates/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface using only built-in Intl and Date, no dependencies.)..

## Decision

No option qualified, so none is adopted. date-fns-lib: failed build after 3 attempt(s): No changes: src/dates/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface using the date-fns library.).. dayjs-lib: failed build after 3 attempt(s): typecheck failed:. native-intl: failed build after 3 attempt(s): No changes: src/dates/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface using only built-in Intl and Date, no dependencies.)..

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
