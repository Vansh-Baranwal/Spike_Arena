import type { ContenderEvidence, Evidence } from './evidence.js';
import { fmt, heaviest, label, limitsFor, margin, outLabel, ranked, scoreOf, verdictLabel } from './format.js';

function metricsLine(e: Evidence, c: ContenderEvidence): string {
  return e.scoring.usedCriteria
    .map((cr) => {
      const v = c.metrics[cr.metric];
      const ci = c.ci[cr.metric];
      return `${label(cr.metric)} ${fmt(v)}${ci ? ` [${fmt(ci.low)}..${fmt(ci.high)}]` : ''}`;
    })
    .join(', ');
}

/** Empty when the option was never scored against another one. */
function scoreText(e: Evidence, id: string): string {
  const score = scoreOf(e, id);
  return score === undefined ? '' : `Score ${fmt(score)}/100. `;
}

function decisionText(e: Evidence): string {
  const v = e.verdict;
  if (v.kind === 'WINNER' && v.winner) {
    const m = margin(e);
    return `Adopt **${v.winner}**${m === undefined ? '' : `, ahead by ${fmt(m)} points`}. ${v.reasons.join('. ')}.`;
  }
  if (v.kind === 'TOO_CLOSE_TO_CALL') {
    return `No option is adopted on this evidence. ${v.reasons.join('. ')}. Choose on the trade-offs below, or re-run with more benchmark runs on ${label(heaviest(e) ?? 'the heaviest metric')}.`;
  }
  if (v.kind === 'UNCONTESTED' && v.candidate) {
    return `No winner is declared. **${v.candidate}** passed every check, but no other option did, so there is nothing to compare it with. ${v.reasons.slice(1).join('. ')}`.trimEnd();
  }
  if (v.kind === 'INCONCLUSIVE') {
    return `No conclusion. At least one option was never built, so this run is not evidence against it. ${v.reasons.join('. ')}.`;
  }
  return `No option qualified, so none is adopted. ${v.reasons.join('. ')}.`;
}

/** An Architecture Decision Record written only from evidence.json. */
export function renderAdr(e: Evidence, adrNumber: number): string {
  const options = ranked(e).map((c) => {
    if (!c.qualified) return `- **${c.id}**: ${c.brief} ${outLabel(c)}.`;
    return `- **${c.id}**: ${c.brief} ${scoreText(e, c.id)}${metricsLine(e, c)}.`;
  });
  const dropped = e.scoring.droppedCriteria.map((d) => `- ${label(d.metric)} (weight ${d.weight}) was not used: ${d.reason}.`);
  const lines = [
    `# ADR-${String(adrNumber).padStart(3, '0')}: ${e.decision.question}`,
    '',
    `- Status: ${e.verdict.kind === 'WINNER' ? 'Proposed (awaiting human approval)' : 'Open'}`,
    `- Date: ${e.finishedAt.slice(0, 10)}`,
    `- Verdict: ${verdictLabel(e.verdict.kind)}`,
    `- Evidence: reports/${e.runId}/${e.decision.id}/evidence.json (run ${e.runId})`,
    '',
    '## Context',
    '',
    `Every option was implemented by Tirion behind the same interface (seam \`${e.decision.seam}\`) in ${e.decision.targetRepo}, ` +
      `checked against the same ${e.referee.visibleFiles} visible contract-test file(s) and ${e.referee.holdoutFiles} hidden holdout file(s) ` +
      `(frozen, sha ${e.referee.combinedSha.slice(0, 12)}), required to pass the SonarQube quality gate on its own pull request, then benchmarked with interleaved runs.`,
    '',
    '## Options',
    '',
    ...options,
    '',
    '## Decision',
    '',
    decisionText(e),
    '',
    '## Consequences',
    '',
    ...e.scoring.usedCriteria.map((cr) => `- ${label(cr.metric)} carried weight ${fmt(cr.weight)} (${cr.direction} is better).`),
    ...dropped,
    '',
    '## What this evidence does not show',
    '',
    ...limitsFor(e.decision.seam).map((l) => `- ${l}`),
    '',
  ];
  return lines.join('\n');
}
