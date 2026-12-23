# ADR-002: Which approach should validate incoming order requests?

- Status: Proposed (awaiting human approval)
- Date: 2026-12-23
- Verdict: WINNER
- Evidence: reports/night-20261223-1603/validation/evidence.json (run night-20261223-1603)

## Context

Every option was implemented by Tirion behind the same interface (seam `validation`) in https://github.com/Vansh-Baranwal/arena-target-sample, checked against the same 2 visible contract-test file(s) and 1 hidden holdout file(s) (frozen, sha fdd0b6355066), required to pass the SonarQube quality gate on its own pull request, then benchmarked with interleaved runs.

## Options

- **zod**: Implement the interface using the zod library. Score 100.0/100. p95 latency (ms) 0.133 [0.127..0.143], heap (MB) 8.26, bundle (KB) 56.8, cognitive complexity 20.0, Sonar issues 0.
- **valibot**: Implement the interface using the valibot library. Disqualified: failed contract after 3 attempt(s): contract tests failed:.
- **handrolled**: Implement the interface with no runtime dependencies. Disqualified: failed build after 3 attempt(s): No changes: src/validation/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface with no runtime dependencies.)..

## Decision

Adopt **zod**. only qualified option.

## Consequences

- p95 latency (ms) carried weight 35.0 (lower is better).
- heap (MB) carried weight 15.0 (lower is better).
- bundle (KB) carried weight 20.0 (lower is better).
- cognitive complexity carried weight 15.0 (lower is better).
- Sonar issues carried weight 15.0 (lower is better).

## What this evidence does not show

- Runs on one machine, in one Node version; other hardware can rank options differently.
- Micro-benchmarks in a warm process; cold start, GC pauses over hours and real traffic shapes are not measured.
- Maintainability is judged only by SonarQube measures (issues, cognitive complexity), not by a human review.
- Validation inputs are synthetic orders; very deep or hostile payloads are not covered.
