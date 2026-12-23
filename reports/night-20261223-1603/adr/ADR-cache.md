# ADR-001: Which in-process cache should back product lookups?

- Status: Proposed (awaiting human approval)
- Date: 2026-12-23
- Verdict: WINNER
- Evidence: reports/night-20261223-1603/cache/evidence.json (run night-20261223-1603)

## Context

Every option was implemented by Tirion behind the same interface (seam `cache`) in https://github.com/Vansh-Baranwal/arena-target-sample, checked against the same 2 visible contract-test file(s) and 1 hidden holdout file(s) (frozen, sha 8ae4d924cda8), required to pass the SonarQube quality gate on its own pull request, then benchmarked with interleaved runs.

## Options

- **lru-cache-lib**: Implement the interface using the lru-cache library. Score 99.3/100. p95 latency (ms) 0.613 [0.531..0.657], throughput (ops/s) 5,191,562, heap (MB) 8.05, Sonar issues 0.
- **quick-lru-lib**: Implement the interface using the quick-lru library. Score 71.1/100. p95 latency (ms) 1.85 [1.75..2.03], throughput (ops/s) 4,260,190, heap (MB) 7.72, Sonar issues 0.
- **map-handrolled**: Implement an LRU cache with a Map and no runtime dependencies. Disqualified: failed build after 3 attempt(s): No changes: src/cache/impl.ts is still the baseline implementation. Replace it with your option (Implement an LRU cache with a Map and no runtime dependencies.)..

## Decision

Adopt **lru-cache-lib**, ahead by 28.1 points. lru-cache-lib leads by 28.14 points (≥ 8). CIs on heaviest metric (p95_latency_ms) do not overlap.

## Consequences

- p95 latency (ms) carried weight 35.3 (lower is better).
- throughput (ops/s) carried weight 29.4 (higher is better).
- heap (MB) carried weight 17.6 (lower is better).
- Sonar issues carried weight 17.6 (lower is better).
- cognitive complexity (weight 15) was not used: not measured for every qualified contender.

## What this evidence does not show

- Runs on one machine, in one Node version; other hardware can rank options differently.
- Micro-benchmarks in a warm process; cold start, GC pauses over hours and real traffic shapes are not measured.
- Maintainability is judged only by SonarQube measures (issues, cognitive complexity), not by a human review.
- Cache scenarios are single-threaded and in-process; memory per entry and TTL behaviour are not measured.
