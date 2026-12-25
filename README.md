# Spike Arena

**Settle engineering decisions by experiment, not opinion.**

You describe a decision ("which validation library should we use?") on the arena screen or in a small YAML file. A crew of
[Omega](https://github.com/future-agi/omega) agents has [Tirion](https://www.tirioncode.com) build **every option**
in its own git worktree, holds each one to the same contract tests, hidden holdout tests and the **SonarQube quality
gate on its own pull request**, benchmarks the survivors fairly, and leaves you a report and an
evidence-based decision record (ADR). It survives a crash and resumes without redoing finished work.

Built for the [Night Shift hackathon](https://www.wemakedevs.org/hackathons/nightshift) (WeMakeDevs, Sonar, Future AGI).

## What the agents do

Each decision runs as an Omega workflow with explicit handoffs. Omega checkpoints after every step, and every step is
idempotent on its own, so a step that was running when the process died is re-run without repeating finished work.

| Role | Does | Never does |
|---|---|---|
| **Referee** | Freezes the interface, contract tests, holdout tests and benchmark scenarios (SHA-256) before any contender starts | Touch contender code |
| **Contender** (one per option) | Hands the option to **Tirion** in its own worktree (`tirion --prompt`, headless). Then runs install, typecheck, contract tests, the **hidden** holdout tests, a tamper check, pushes a PR and waits for the **SonarQube gate**. Failures (test output, gate conditions and issues) go back to Tirion for the next attempt, within the budget | Write code itself; see other contenders; see the holdout tests |
| **Judge** | Refuses to run if referee hashes changed. Benchmarks qualified contenders with interleaved batches (A,B,C then B,C,A...), adaptive stopping on the bootstrap CI, then scores and decides | Crown a winner the evidence does not support |
| **Historian** | Writes `report.md`, a one-page `report.html` bracket and an ADR per decision **from `evidence.json` only** | Invent numbers |

**Nothing merges until SonarQube passes it, and nothing merges automatically at all.** Winners are proposed as pull
requests in the target repo for a human to approve.

### Verdicts

- **WINNER**: top score leads by at least `min_score_margin` points **and** the confidence intervals of the
  heaviest-weighted metric do not overlap. Needs at least two qualified options.
- **ONLY ONE OPTION QUALIFIED**: nothing to compare it with, so it is named but not called a winner.
- **TOO CLOSE TO CALL**: otherwise. The report lists the trade-offs and what would break the tie.
- **NO QUALIFIED OPTION**: every contender was built and failed a check (tests, holdout, tamper, gate). The report says why.
- **INCONCLUSIVE**: nothing qualified, and at least one option never got a finished build.

An option is **disqualified** only when a finished implementation failed a check. If the coding agent ran out of time,
never wrote the code, or a package install or PR step failed, the option is **not tested**: that is no evidence
against it, and the report says so.

Scores are ratio-to-best (a contender 10% slower than the best scores ~91, not 0), so a small gap stays small.
A metric that was not measured for every qualified contender is dropped and the weights rescaled, and the report says so.

## Run it

Requirements: Node.js 22.18+, git and [Tirion](https://www.tirioncode.com) with a model that can call tools. Contests in a
GitHub repository also need the GitHub CLI (`gh auth login`) and a SonarQube Cloud project for that repo.

```bash
npm ci
cp .env.example .env          # fill in SONAR_TOKEN, SONAR_ORGANIZATION, SONAR_PROJECT_KEY_TARGET, TARGET_REPO_URL ...
npx tsx src/runners/cli/main.ts doctor
```

### The arena screen

```bash
npm run ui                    # builds the screen and serves it at http://localhost:4173
```

![A race in the arena](web/arena.png)

The first start walks through signing in with Google (only when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set) and one
model key, with a link to the page that creates it. The key is checked with the provider and kept in Tirion's own key store.

**Your own project.** Choose the folder, the part of it to change, and describe your idea or options.

1. The project is copied into a git repository of the arena's own. Your folder and its git history are only read. `.env`
   files, private keys, `.npmrc` and everything in `.gitignore` are left out of the copy.
2. Spiky, the planning agent, reads the part and proposes rules, options and races. You change what you like, then press Start.
3. Every option is built in its own copy, and **your present code races along**. An option may change only the chosen part and the
   dependencies; anything else it touched is undone. It has to pass Spiky's tests, the hidden tests, your own `npm test`
   and `tsc` (when those passed before), and Sonar's rules without a new issue.
4. Click an option to see its exact changes, and put them in your project or save the result as a new folder. Files you edited in
   the meantime are never overwritten, and the old versions are kept.

Limits today: JavaScript and TypeScript projects, installed with npm; code that runs in plain Node.js without a server, database
or browser. The copies keep options apart, but their tests run as normal programs on your computer, with keys removed from their
environment. It is not a sandbox against hostile code. The model provider you chose sees the code the agents read.

SonarQube Cloud checks the contests in a GitHub repository. For a folder on your computer the arena runs Sonar's published rules
(`eslint-plugin-sonarjs`) locally instead, uploads nothing, and the report says so. That is not the same as the full quality gate.

**No project?** Ask a general question in any form, or drop a file. The options are then built as small modules in the target repo.

- Spiky plans without any tools, so pasted text cannot make it run or open anything.
- For a general question it then writes the shared interface, the tests, the hidden tests and the workloads on a branch `arena/course/<id>` of the
  target repo. The engine checks them before any contender starts: types, a reference implementation that must pass, an empty
  one that must fail, timing in a measurable range, and a separate audit that rejects tests the rules do not decide.
- Reading tests for fairness is itself done by a model, so look at the course branch when a result surprises you.
- New: planning and course building were tried with a real model, but neither a typed question nor a contest in your own project has
  been run to a verdict with one yet. The project contest was tested from folder to applied change with a scripted coding agent.
- It can only settle what runs alone in Node.js. Databases, cloud services and UI frameworks are refused with a reason.
- The server listens on this computer only and answers only its own page.

### Commands

| Command | What it does |
|---|---|
| `arena doctor` | Checks node, git, gh, tirion, SonarQube settings (never prints secrets), the target repo, disk |
| `arena run decisions/01-validation.spike.yaml --quick` | **Day Mode**: one decision in the foreground, small benchmark budget |
| `arena night decisions --max-hours 6.5` | **Night Mode**: the durable queue. Starting it again resumes the unfinished run |
| `arena ui [port]` | Opens the arena screen (after `npm run ui` has built it once) |
| `arena resume [run-id]` | Resume the latest unfinished run. With an id, also continues a finished run that still has open decisions |
| `arena report <run-id>` | Regenerate report and ADRs from saved evidence |
| `node scripts/supervise.mjs decisions --max-hours 6.5` | Night Mode under a supervisor that restarts it after a crash and logs every restart |

(`arena` is `npx tsx src/runners/cli/main.ts` until you `npm run build`.)

Outputs: `runs/<run-id>.log` (append-only, timestamped, secrets redacted), `reports/<run-id>/report.md`,
`report.html`, `<decision>/evidence.json`, `adr/ADR-<decision>.md`. Checkpoints live in `.arena/state/<run-id>/`.

### The pull-the-plug test

1. `arena night decisions` and wait until a contender is building or benchmarking.
2. Kill it hard (close the terminal, `taskkill /F`, `kill -9`).
3. Start the same command again. The log shows `LOCK_TAKEOVER`, `RESUMED run=... decision=... contender=... step=k/N`,
   leftover Tirion processes from the dead run are killed, a half-built worktree is reset, finished contenders are
   skipped (`SKIP (already done)`), and benchmarking continues from the next unsaved batch.

Why it holds: every state file is written atomically (temp file, fsync, rename); each step has an idempotency key;
benchmark samples are appended per batch and are the source of truth for what already ran; a lock file with a
heartbeat detects a dead process. `tests/engine/pipeline.test.ts` and `tests/runners/arena.test.ts` crash runs at
different points and assert with call-count fakes that no finished build or batch runs twice.

## Fairness rules

Every contender starts from an empty implementation file, with the packages listed for it in the decision file
(`packages: ["zod@4.6.7"]`) already installed. Code that copies the target's original implementation, or never imports
the library it is named after, is rejected.

Same interface, same visible and hidden tests, same benchmark scenarios, same prompt skeleton
(`src/engine/prompt.ts`), same model route and budgets for every contender. Referee artifacts are hashed; a contender
that edits them fails. Holdout tests are removed from the worktree while Tirion works and restored for judging; their
failures are reported to Tirion only as counts. Contender code is untrusted: checks and benchmarks run with timeouts
and with every `*TOKEN*`, `*KEY*`, `*SECRET*` variable removed from the environment.

## Repository layout

```
src/core/       pure logic: decision schema, artifact freezing, scoring + bootstrap CI, verdict, state machine, report rendering
src/adapters/   thin, mockable wrappers: Tirion (coding agent), SonarQube Cloud (gate), git/gh worktrees, benchmark runner
src/engine/     the checkpointed decision pipeline, checks, metrics, atomic store, lock
src/runners/    Omega crew (workflow) + durable queue + CLI + the local server of the arena screen
web/            the arena screen: hand-drawn SVG characters, choreography made from the run log
scripts/        supervisor; local proxy for NVIDIA NIM models (see below)
decisions/      nine decision files (packages were pinned after the overnight run)
```

The target repo the contenders are built in: [arena-target-sample](https://github.com/Vansh-Baranwal/arena-target-sample)
(three seams: validation, cache, dates; contract tests, holdout tests, benchmarks; its own SonarQube project).

## Models

Tirion runs on any provider. The overnight run used **Nemotron 3 Ultra on NVIDIA NIM** (free developer tier); the later dates
run used **Gemini 3.1 Flash-Lite**. A free tier with a daily request limit can run out during one new question. Nemotron
sometimes fills optional tool arguments with placeholder strings such as `"None"`, which Tirion correctly rejects;
`scripts/nim-proxy.mjs` is a small local OpenAI-compatible proxy that removes those placeholders and retries stalled
upstream calls. `TIRION_ROUTES` lists fallback models: if a provider refuses a build (quota, credits, model gone or unreachable), the next route
is used for that and later builds, and the report records which model built what.

## Honest limits

- Benchmarks are micro-benchmarks on one machine; see "What this does not measure" in every report.
- Per-contender SonarQube checks use PR analysis on the free plan (CI scan + Web API). A gate result can take a few
  minutes per attempt.
- Tirion runs contender builds with `--prompt-permission-mode auto-approve-ask` inside its sandbox, with network
  limited to the npm registry (`--allow-network=registry.npmjs.org`).

## The unattended run (`runs/night-20261223-1603.log`)

Started 2026-12-23 16:03 IST under `scripts/supervise.mjs` with nine decisions and `--max-hours 6.2`.
The log was never edited. **Two interruptions, disclosed here:**

1. **19:09, bug-fix restart.** Contenders whose Tirion build timed out without changing `impl.ts` still passed the
   tests (the target's baseline implementation passes them), then failed at `gh pr create` ("no commits"), and that
   failure ended the whole decision. We committed a fix (`3148bed`) and restarted **only the arena process**; the
   supervisor logged `PROCESS_STOPPED` / `SUPERVISOR_RESTART 1` and the run resumed on the same run id
   (`RESUMED ... restart=1`), skipping finished work.
2. **21:28, machine reboot.** The PC had to be restarted. The supervisor went down with it; after the reboot it was
   started again by hand and the run resumed at 21:31 (`LOCK_TAKEOVER`, `RESUMED ... restart=2`, half-built worktree
   reset). This is the pull-the-plug behaviour in practice, but it was a human action.

So the log spans 16:03 to 23:11 (about 7 hours), but the longest untouched stretch is 16:03 to 19:09.

### Corrections to that run's results

The files in `reports/night-20261223-1603/` are unchanged, but reviewing them turned up errors. Do not rely on its verdicts:

- **cache**: the `quick-lru-lib` contender (PR #5) only changed `package.json`; its code was still the target's original
  implementation. So `lru-cache` beat that code, not `quick-lru`.
- **validation**: `zod` was the only option that qualified. It was called a winner without a comparison.
- **Hand-written and native options** were disqualified for "no changes" because the target already contained such an
  implementation, so the agent saw nothing to do.
- **Library options** often could not install their package: Tirion blocks `npm install` unless the command names the
  allowed registry. Together with slow model responses, this used up the 20-minute limit.

The code now prevents each of these (see "Verdicts" and "Fairness rules"), except slow model responses, which depend on the
provider. The overnight run has not been repeated since, but one decision has: in `reports/day-20261224-2159/` all three date
options qualified on their first attempt, and the verdict was **too close to call** (52.4, 52.1 and 47.5 points).

## AI tools used

- **Tirion** (Sonar) - coding agent. Wrote the project scaffold, the core logic (decision schema, freezing, scoring,
  verdict rules, state machine) and the target sample app, and writes **every contender implementation** at runtime.
  Model: Nemotron 3 Ultra via NVIDIA NIM.
- **Kiro** (AI assistant) - planning, writing Tirion's prompts, reviewing and testing Tirion's output, repo/CI/SonarQube
  setup, the NIM proxy, and, because of the deadline, the adapters, engine, Omega runner, CLI, reports and most tests.
- **Claude Code** (Anthropic) - after the overnight run: the fairness and verdict fixes, the arena screen, Spiky and their tests.

The git history shows which commits came from which.

## License

Apache-2.0
