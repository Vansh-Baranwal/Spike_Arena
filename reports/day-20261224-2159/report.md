# Spike Arena morning report

Good morning. 1 decision tested overnight: 0 clear winners, 1 too close to call, 0 with no qualified option.


## Bracket

### dates: Which approach should format and parse dates in the reporting module?

Verdict: **TOO CLOSE TO CALL**

| Option | Status | Score | p95 latency (ms) | bundle (KB) | heap (MB) | cognitive complexity | Sonar issues |
|---|---|---|---|---|---|---|---|
| dayjs-lib | qualified | 52.4 | 71.5 (70.7-72.5) | 16.5 | 8.27 | 6 | 0 |
| date-fns-lib | qualified | 52.1 | 13.9 (13.6-14.2) | 27.1 | 11.0 | 8 | 7 |
| native-intl | qualified | 47.5 | 96.0 (93.8-98.1) | 1.5 | 7.67 | 16.0 | 7 |

## Winners, with evidence

- None tonight. No winner was declared without evidence.

## Too close to call

- **dates**: Top two separated by only 0.28 points (< 8). To break the tie: more runs on p95 latency (ms), or pick on the metric you care about most.

## What went wrong

- Nothing. Suspicious, but true.

## What this does not measure

- Runs on one machine, in one Node version; other hardware can rank options differently.
- Micro-benchmarks in a warm process; cold start, GC pauses over hours and real traffic shapes are not measured.
- Maintainability is judged only by SonarQube measures (issues, cognitive complexity), not by a human review.
- Date scenarios use a fixed set of time zones and patterns; locale coverage and DST edge cases beyond the tests are not measured.

## Needs you

- Decide dates yourself: the evidence could not separate the top options (see trade-offs).

## Receipts

| Decision | Contender | Sonar gate | Issues | Tirion attempts | Tirion time | Cost |
|---|---|---|---|---|---|---|
| dates | date-fns-lib | OK | 7 | 1 | 3 min | $0.0538 |
| dates | dayjs-lib | OK | 0 | 1 | 3 min | $0.0621 |
| dates | native-intl | OK | 7 | 1 | 2 min | $0.0339 |

Machine: 12th Gen Intel(R) Core(TM) i5-12450HX x12, 15.7 GB, win32 10.0.26300, Node v24.22.3.
Run day-20261224-2159, 2026-12-24T16:29:19.523Z to 2026-12-24T16:59:51.702Z. 3 Tirion attempts, $0.1498 reported model cost. Log: D:\Some_stuffs\Night Shift\Spike_Arena\runs\day-20261224-2159.log.
