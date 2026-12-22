# Spike Arena

Spike Arena settles engineering decisions by experiment, not opinion. A developer describes a decision ("which validation library?"), and overnight a crew of AI agents builds every option in isolated git worktrees, checks each against the same contract tests and the SonarQube quality gate, benchmarks each one fairly, and leaves a morning report plus an evidence-based decision record (ADR). It survives crashes and resumes without redoing finished work.

## Setup

- Node.js 22.18+
- `npm ci`
- Copy `.env.example` to `.env` and fill in any required secrets

## Usage

```bash
# Run a single decision (Day Mode)
arena run decisions/01-validation.spike.yaml

# Run overnight queue (Night Mode)
arena night decisions/

# Resume a stopped run
arena resume <run-id>

# Generate report
arena report <run-id>
```

## AI Tools Used

- **Tirion** (main coding agent, models via NVIDIA NIM: Nemotron 3 Ultra)
- **Kiro** (assistant for planning, prompting Tirion, review and repo/CI setup)

## License

Apache-2.0