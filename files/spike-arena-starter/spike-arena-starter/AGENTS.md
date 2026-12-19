# AGENTS.md — Spike Arena

You are the coding agent (Tirion) building **Spike Arena** for the **Night Shift** hackathon
(WeMakeDevs, sponsored by Sonar and Future AGI). Read this file fully before doing anything.
Then read the docs in the order listed under "Read order".

## What we are building (one paragraph)

Spike Arena settles engineering decisions by experiment, not opinion. A developer describes a
decision ("which validation library?"). Overnight, a small crew of Omega agents builds **every
option** in isolated git worktrees (code is written only by Tirion), checks each against the
same contract tests and the SonarQube quality gate, benchmarks each one fairly, and leaves a
morning report plus an evidence-based decision record (ADR). It must survive a crash and resume
without redoing finished work.

## Hard rules (from the hackathon rules; breaking any of these disqualifies the project)

1. Code, agents and the SonarQube project must be **created during Dec 17–23, 2026 (IST)**.
2. The project is **built with Tirion** (you). List any other AI tools in the README.
3. Agents **run on Omega** (`@future-agi/omega-core`, `@future-agi/omega-sdk`,
   `@future-agi/omega-memory`; Node.js 22.18+). **Never install anything from the `@omega/*` scope.**
4. Repo is **public**, has an **open-source license** (Apache-2.0), a README, and **no committed secrets**.
5. **`main` must pass the event's SonarQube Cloud quality gate. Never change, weaken or work around the gate.**
   Do not add exclusions just to dodge findings. Fix the code.
6. Agents must run **unattended for 6+ continuous hours**, with the full log in `runs/`.
   **Never fake, edit or pad logs** (no `sleep` loops to fill time). Faked logs = disqualification.
7. **Pull-the-plug test**: kill the process mid-job, restart, and it resumes from the last saved
   step without redoing finished work. This is demoed and re-run live by judges.
8. No employer code, data or secrets.

Full rules, scoring and checklist: `docs/RULES_AND_SCORING.md`.

## Read order

1. `docs/RULES_AND_SCORING.md` — what judges check and how points are won
2. `docs/SPEC.md` — what to build (CLI, decision file, crew roles, verdict rules)
3. `docs/ARCHITECTURE.md` — modules, state machine, checkpoints, resume rules
4. `docs/BUILD_PLAN.md` — ordered tasks with acceptance criteria and the day-by-day schedule
5. `docs/TIRION_PROMPTS.md` — the prompts the human will paste to you, phase by phase
6. `docs/DEMO_AND_REPORT.md` — demo script, morning report, submission checklist
7. `decisions/*.spike.yaml` — example decision files

## Working agreement

- **Plan first, then build.** For each phase: state a short plan, build, run tests, commit.
- **Commit small and often** with clear messages. Push so SonarQube analyses every push.
- **Keep the quality gate green on `main` at all times.** Run the Sonar checks before every merge to `main`.
  Work on feature branches; merge only when tests and the gate pass.
- **Tests are required.** The default Sonar gate usually checks coverage on new code, duplication and
  new issues. Wire coverage (lcov) into Sonar on day one. Confirm the exact gate on the Sonar project.
- **TypeScript, strict mode, ESM, Node 22.18+.** No `any` without a comment. Small, pure functions in `core/`.
- **Secrets only via environment variables.** Keep `.env.example` current. Never print tokens in logs.
- **Only Tirion edits code inside contender worktrees.** Omega agents orchestrate; they hand every code
  change to Tirion through the adapter. Agents must never write source files directly.
- **Nothing merges until the quality gate passes.** The arena never auto-merges a winner; it opens a
  branch/PR for a human to approve.
- **Be honest in outputs.** If two options are too close to call, say so. If something failed, report it.

## Known unknowns — verify early, do not guess

| Unknown | How to resolve | When |
|---|---|---|
| Tirion's exact headless flags (permission mode, output format, max turns) | Read https://www.tirioncode.com/docs/automation/ and run `tirion --help`. The hackathon page confirms only `tirion --prompt`. | Day 1 |
| Which SonarQube Cloud mechanism works on the free plan for per-contender checks (PR analysis via GitHub PRs, `sonar verify`, or Web API) | Do the "Sonar spike" in `docs/BUILD_PLAN.md` task T1 and write the finding in `docs/DECISIONS_LOG.md` | Day 1 |
| Whether `defineCrew` supports parallel tasks, or contenders should run as separate durable runs | Read Omega cookbook recipes 39, 41, 46, 52 and the "supervise CLI coding agents" how-to | Day 1 |
| Which quality gate the event applies | Check the SonarQube Cloud project settings and the hackathon Discord/Resources | Day 1 |

Confirmed Omega exports (from the Omega README): `agent`, `createOmega`, `createProviderFromModel`,
`defineCrew`, `runAgent`, `DurableRunController`, `DurableRunWorker`, `FileDurableRunStore`,
`FileMemoryStore`. Model strings look like `vendor:model` (for example `ollama:<model>` for a local model).

## Definition of done (project level)

- [ ] `arena run decisions/01-validation.spike.yaml` works end to end (Day Mode, minutes)
- [ ] `arena night decisions/` works as a durable overnight queue (Night Mode, hours)
- [ ] Kill and restart resumes at the exact unit of work; logs show `RESUMED`
- [ ] Report: `report.md` + one-page `report.html` bracket + `ADR-*.md` per decision
- [ ] Quality gate passes on `main` with real, tested code
- [ ] README explains what agents do and how to run them
- [ ] A real 6+ hour unattended run is committed in `runs/`

## If you are unsure

Stop and ask the human. Do not invent APIs, do not weaken checks, do not fake output.
