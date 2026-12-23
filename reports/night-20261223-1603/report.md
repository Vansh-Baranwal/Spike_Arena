# Spike Arena morning report

Good morning. 3 decisions tested overnight: 2 clear winners, 0 too close to call, 1 with no qualified option, 6 unfinished.

> MVP of the night: lru-cache-lib (cache), ahead by 28.1 points.
> Hardest fight: map-handrolled (cache) needed 3 Tirion attempts and still did not qualify.

## Bracket

### cache: Which in-process cache should back product lookups?

Verdict: **WINNER** (lru-cache-lib)

| Option | Status | Score | p95 latency (ms) | throughput (ops/s) | heap (MB) | Sonar issues |
|---|---|---|---|---|---|---|
| lru-cache-lib | winner | 99.3 | 0.613 (0.531-0.657) | 5,191,562 | 8.05 | 0 |
| quick-lru-lib | qualified | 71.1 | 1.85 (1.75-2.03) | 4,260,190 | 7.72 | 0 |
| map-handrolled | DQ: failed build after 3 attempt(s): No changes: src/cache/impl.ts is still the baseline implementation. Replace it with your option (Implement an LRU cache with a Map and no runtime dependencies.). | - | n/a | n/a | n/a | n/a |

### dates: Which approach should format and parse dates in the reporting module?

Verdict: **NO QUALIFIED OPTION**

| Option | Status | Score | p95 latency (ms) | bundle (KB) | heap (MB) | cognitive complexity | Sonar issues |
|---|---|---|---|---|---|---|---|
| date-fns-lib | DQ: failed build after 3 attempt(s): No changes: src/dates/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface using the date-fns library.). | - | n/a | n/a | n/a | n/a | n/a |
| dayjs-lib | DQ: failed build after 3 attempt(s): typecheck failed: | - | n/a | n/a | n/a | n/a | n/a |
| native-intl | DQ: failed build after 3 attempt(s): No changes: src/dates/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface using only built-in Intl and Date, no dependencies.). | - | n/a | n/a | n/a | n/a | n/a |

### validation: Which approach should validate incoming order requests?

Verdict: **WINNER** (zod)

| Option | Status | Score | p95 latency (ms) | heap (MB) | bundle (KB) | cognitive complexity | Sonar issues |
|---|---|---|---|---|---|---|---|
| zod | winner | 100.0 | 0.133 (0.127-0.143) | 8.26 | 56.8 | 20.0 | 0 |
| valibot | DQ: failed contract after 3 attempt(s): contract tests failed: | - | n/a | n/a | n/a | n/a | n/a |
| handrolled | DQ: failed build after 3 attempt(s): No changes: src/validation/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface with no runtime dependencies.). | - | n/a | n/a | n/a | n/a | n/a |

## Winners, with evidence

- **cache**: lru-cache-lib. lru-cache-lib leads by 28.14 points (≥ 8); CIs on heaviest metric (p95_latency_ms) do not overlap. ADR: reports/night-20261223-1603/adr/ADR-cache.md
- **validation**: zod. only qualified option. ADR: reports/night-20261223-1603/adr/ADR-validation.md

## Too close to call

- None.

## What went wrong

- cache/map-handrolled attempt 1: No changes: src/cache/impl.ts is still the baseline implementation. Replace it with your option (Implement an LRU cache with a Map and no runtime dependencies.).
- cache/map-handrolled attempt 2: No changes: src/cache/impl.ts is still the baseline implementation. Replace it with your option (Implement an LRU cache with a Map and no runtime dependencies.).
- cache/map-handrolled attempt 3: No changes: src/cache/impl.ts is still the baseline implementation. Replace it with your option (Implement an LRU cache with a Map and no runtime dependencies.).
- dates/date-fns-lib attempt 1: No changes: src/dates/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface using the date-fns library.).
- dates/date-fns-lib attempt 2: No changes: src/dates/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface using the date-fns library.).
- dates/date-fns-lib attempt 3: No changes: src/dates/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface using the date-fns library.).
- dates/dayjs-lib attempt 1: No changes: src/dates/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface using the dayjs library.).
- dates/dayjs-lib attempt 2: No changes: src/dates/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface using the dayjs library.).
- dates/dayjs-lib attempt 3: typecheck failed:
- dates/native-intl attempt 1: No changes: src/dates/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface using only built-in Intl and Date, no dependencies.).
- dates/native-intl attempt 2: No changes: src/dates/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface using only built-in Intl and Date, no dependencies.).
- dates/native-intl attempt 3: No changes: src/dates/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface using only built-in Intl and Date, no dependencies.).
- validation/valibot attempt 1: install failed:
- validation/valibot attempt 2: typecheck failed:
- validation/valibot attempt 3: contract tests failed:
- validation/handrolled attempt 1: No changes: src/validation/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface with no runtime dependencies.).
- validation/handrolled attempt 2: No changes: src/validation/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface with no runtime dependencies.).
- validation/handrolled attempt 3: No changes: src/validation/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface with no runtime dependencies.).
- 16:38 contender decision=validation contender=valibot attempt=1 BUILD_FAILED install failed:
- 16:58 contender decision=validation contender=valibot attempt=2 BUILD_FAILED typecheck failed: | src/validation/impl.ts(24,6): error TS2353: Object literal may only specify known properties, and 'strict' does not exist in type '(issue: ObjectIssue) => string'. | src/validation/impl.ts(54,6): error TS2353: Object literal may only specify known properties, and 'strict' does not exist in type '(issue: ObjectIssue) =
- 17:12 contender decision=validation contender=valibot attempt=3 CONTRACT_FAILED contract tests failed:
- 17:12 contender decision=validation contender=valibot DISQUALIFIED failed contract after 3 attempt(s): contract tests failed:
- 19:09 arena PROCESS_STOPPED (supervisor detected exit code=1)
- 19:09 arena SUPERVISOR_RESTART 1
- 19:09 arena LOCK_TAKEOVER stale lock of pid=38300 (process no longer running)
- 19:09 arena RESUMED run=night-20261223-1603 decision=validation contender=handrolled step=4/7 restart=1
- 19:09 contender decision=validation contender=handrolled attempt=1 GATE_FAILED No changes: src/validation/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface with no runtime dependencies.).
- 19:28 contender decision=validation contender=handrolled attempt=2 BUILD_FAILED No changes: src/validation/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface with no runtime dependencies.).
- 19:48 contender decision=validation contender=handrolled attempt=3 BUILD_FAILED No changes: src/validation/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface with no runtime dependencies.).
- 19:48 contender decision=validation contender=handrolled DISQUALIFIED failed build after 3 attempt(s): No changes: src/validation/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface with no runtime dependencies.).
- 19:49 contender decision=cache contender=map-handrolled attempt=1 GATE_FAILED No changes: src/cache/impl.ts is still the baseline implementation. Replace it with your option (Implement an LRU cache with a Map and no runtime dependencies.).
- 20:09 contender decision=cache contender=map-handrolled attempt=2 BUILD_FAILED No changes: src/cache/impl.ts is still the baseline implementation. Replace it with your option (Implement an LRU cache with a Map and no runtime dependencies.).
- 20:18 contender decision=cache contender=map-handrolled attempt=3 BUILD_FAILED No changes: src/cache/impl.ts is still the baseline implementation. Replace it with your option (Implement an LRU cache with a Map and no runtime dependencies.).
- 20:18 contender decision=cache contender=map-handrolled DISQUALIFIED failed build after 3 attempt(s): No changes: src/cache/impl.ts is still the baseline implementation. Replace it with your option (Implement an LRU cache with a Map and no runtime dependencies.).
- 20:19 contender decision=dates contender=date-fns-lib attempt=1 GATE_FAILED No changes: src/dates/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface using the date-fns library.).
- 20:39 contender decision=dates contender=date-fns-lib attempt=2 BUILD_FAILED No changes: src/dates/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface using the date-fns library.).
- 20:59 contender decision=dates contender=date-fns-lib attempt=3 BUILD_FAILED No changes: src/dates/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface using the date-fns library.).
- 20:59 contender decision=dates contender=date-fns-lib DISQUALIFIED failed build after 3 attempt(s): No changes: src/dates/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface using the date-fns library.).
- 21:19 contender decision=dates contender=dayjs-lib attempt=1 BUILD_FAILED No changes: src/dates/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface using the dayjs library.).
- 21:28 arena PROCESS_STOPPED (supervisor detected exit code=1073807364)
- 21:31 arena LOCK_TAKEOVER stale lock of pid=26044 (process no longer running)
- 21:31 arena RESUMED run=night-20261223-1603 decision=dates contender=dayjs-lib step=3/7 restart=2
- 21:51 contender decision=dates contender=dayjs-lib attempt=2 BUILD_FAILED No changes: src/dates/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface using the dayjs library.).
- 22:11 contender decision=dates contender=dayjs-lib attempt=3 BUILD_FAILED typecheck failed: | src/dates/impl.ts(3,17): error TS2307: Cannot find module 'dayjs/plugin/utc' or its corresponding type declarations. | src/dates/impl.ts(4,22): error TS2307: Cannot find module 'dayjs/plugin/timezone' or its corresponding type declarations.
- 22:11 contender decision=dates contender=dayjs-lib DISQUALIFIED failed build after 3 attempt(s): typecheck failed:
- 22:31 contender decision=dates contender=native-intl attempt=1 BUILD_FAILED No changes: src/dates/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface using only built-in Intl and Date, no dependencies.).
- 22:51 contender decision=dates contender=native-intl attempt=2 BUILD_FAILED No changes: src/dates/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface using only built-in Intl and Date, no dependencies.).
- 23:11 contender decision=dates contender=native-intl attempt=3 BUILD_FAILED No changes: src/dates/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface using only built-in Intl and Date, no dependencies.).
- 23:11 contender decision=dates contender=native-intl DISQUALIFIED failed build after 3 attempt(s): No changes: src/dates/impl.ts is still the baseline implementation. Replace it with your option (Implement the interface using only built-in Intl and Date, no dependencies.).
- 23:11 arena STOPPED max-hours=6.2 reached; remaining decisions stay queued

## What this does not measure

- Runs on one machine, in one Node version; other hardware can rank options differently.
- Micro-benchmarks in a warm process; cold start, GC pauses over hours and real traffic shapes are not measured.
- Maintainability is judged only by SonarQube measures (issues, cognitive complexity), not by a human review.
- Cache scenarios are single-threaded and in-process; memory per entry and TTL behaviour are not measured.
- Date scenarios use a fixed set of time zones and patterns; locale coverage and DST edge cases beyond the tests are not measured.
- Validation inputs are synthetic orders; very deep or hostile payloads are not covered.

## Needs you

- Review and approve lru-cache-lib for cache: https://github.com/Vansh-Baranwal/arena-target-sample/pull/4. Nothing was merged.
- dates needs a better brief or a bigger budget: no option qualified.
- Review and approve zod for validation: https://github.com/Vansh-Baranwal/arena-target-sample/pull/3. Nothing was merged.
- validation-schema-libs did not finish; run `arena resume` to continue it.
- cache-eviction did not finish; run `arena resume` to continue it.
- dates-tz-libs did not finish; run `arena resume` to continue it.
- validation-fast-libs did not finish; run `arena resume` to continue it.
- cache-lru-libs did not finish; run `arena resume` to continue it.
- dates-popular-libs did not finish; run `arena resume` to continue it.

## Receipts

| Decision | Contender | Sonar gate | Issues | Tirion attempts | Tirion time | Cost |
|---|---|---|---|---|---|---|
| cache | lru-cache-lib | OK | 0 | 1 | 9 min | $0.0000 |
| cache | quick-lru-lib | OK | 0 | 1 | 20 min | $0.0000 |
| cache | map-handrolled | not reached | - | 3 | 49 min | $0.0000 |
| dates | date-fns-lib | not reached | - | 3 | 60 min | $0.0000 |
| dates | dayjs-lib | not reached | - | 3 | 60 min | $0.0000 |
| dates | native-intl | not reached | - | 3 | 60 min | $0.0000 |
| validation | zod | OK | 0 | 1 | 13 min | $0.0000 |
| validation | valibot | not reached | - | 3 | 54 min | $0.0000 |
| validation | handrolled | not reached | - | 3 | 41 min | $0.0000 |

Machine: 12th Gen Intel(R) Core(TM) i5-12450HX x12, 15.7 GB, win32 10.0.26300, Node v24.22.3.
Run night-20261223-1603, 2026-12-23T10:33:22.353Z to 2026-12-23T17:41:40.609Z. 21 Tirion attempts, $0.0000 reported model cost. Log: D:\Some_stuffs\Night Shift\Spike_Arena\runs\night-20261223-1603.log.
