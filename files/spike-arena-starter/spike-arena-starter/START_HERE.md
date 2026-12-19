# START HERE — Spike Arena starter pack

This pack is **instructions for your coding agent**, not the project's code. The hackathon requires that the
project is built with **Tirion**, so Tirion should write all the code from these specs.

## Today (Sat Dec 19)

1. Register for Night Shift on WeMakeDevs; star `future-agi/omega` (and `tirioncode/tirion`).
2. Install Tirion and Omega (`npm i -g @future-agi/omega`, Node 22.18+). Pick a model (local Ollama is free).
3. Create a **new public GitHub repo** (Apache-2.0) and copy this folder's contents into it. Commit.
4. Sign up for SonarQube Cloud with GitHub and import the repo.
5. Create a small public **target sample app** repo (TypeScript) for the contenders to be built in. Do not use employer code.
6. Open Tirion in the repo folder. Say: "Read AGENTS.md and everything in docs/, then plan." Paste **Prompt 0**
   from `docs/TIRION_PROMPTS.md`, review the plan, then continue with Prompt 1 (Sonar spike).

## Keep in mind

- Deadline: Wed Dec 23, 11:59 PM IST. Aim to submit by 6 PM.
- Start the judged 6-hour run by **Mon Dec 21 ~9 PM**.
- Never weaken the SonarQube gate. Never fake logs.
- List every other AI tool you used (including the chat assistant used for planning) in the README.

## Files

```
AGENTS.md                      # the agent's brief: rules, read order, definition of done
START_HERE.md                  # this file
.env.example
docs/RULES_AND_SCORING.md      # rules, scorecard, submission checklist
docs/SPEC.md                   # what to build
docs/ARCHITECTURE.md           # how to build it (state machine, resume, Omega mapping)
docs/BUILD_PLAN.md             # schedule and tasks T0–T10
docs/TIRION_PROMPTS.md         # prompts to paste, plus the runtime contender prompt
docs/DEMO_AND_REPORT.md        # morning report, demo script, plug-pull, posts
docs/DECISIONS_LOG.md          # fill in as unknowns are resolved
decisions/*.spike.yaml         # three example decisions
```
