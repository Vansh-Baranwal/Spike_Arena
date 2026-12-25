import type { Evidence } from './evidence.js';
import { cell, fmt, heaviest, label, limitsFor, margin, outLabel, ranked, scoreOf, totalAttempts, totalCost, verdictLabel } from './format.js';

export interface Incident {
  at: string;
  text: string;
}

export interface MorningInput {
  runId: string;
  evidences: Evidence[];
  /** Crashes, resumes, retries, gate failures, bench errors, taken from the run log. */
  incidents: Incident[];
  logPath: string;
  startedAt: string;
  finishedAt: string;
  /** Decisions that did not finish (named in "Needs you"). */
  unfinished: string[];
  targetRepoUrl?: string;
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

export function headline(input: MorningInput): string {
  const count = (k: Evidence['verdict']['kind']): number => input.evidences.filter((e) => e.verdict.kind === k).length;
  const parts = [
    `${plural(count('WINNER'), 'clear winner')}`,
    `${count('TOO_CLOSE_TO_CALL')} too close to call`,
    `${count('NO_QUALIFIED_OPTION')} with no qualified option`,
  ];
  if (count('UNCONTESTED')) parts.push(`${count('UNCONTESTED')} with only one option left`);
  if (count('INCONCLUSIVE')) parts.push(`${count('INCONCLUSIVE')} inconclusive`);
  const unfinished = input.unfinished.length ? `, ${input.unfinished.length} unfinished` : '';
  return `Good morning. ${plural(input.evidences.length, 'decision')} tested overnight: ${parts.join(', ')}${unfinished}.`;
}

/** The winner with the biggest margin. */
export function mvp(input: MorningInput): string | undefined {
  const wins = input.evidences
    .filter((e) => e.verdict.kind === 'WINNER' && e.verdict.winner)
    .flatMap((e) => {
      const m = margin(e);
      return m === undefined ? [] : [{ e, m }];
    })
    .sort((a, b) => b.m - a.m);
  const top = wins[0];
  if (!top) return undefined;
  return `MVP of the night: ${top.e.verdict.winner} (${top.e.decision.id}), ahead by ${fmt(top.m)} points.`;
}

const NO_DEP = /hand|native|map|plain|vanilla|builtin|built-in/i;

/** A dependency-free option beating the libraries, or the contender that needed the most attempts. */
export function upset(input: MorningInput): string | undefined {
  for (const e of input.evidences) {
    const w = e.verdict.winner;
    if (e.verdict.kind === 'WINNER' && w && NO_DEP.test(w)) return `Biggest upset: ${w} beat the libraries in ${e.decision.id} with zero dependencies.`;
  }
  const strugglers = input.evidences.flatMap((e) => e.contenders.map((c) => ({ e, c }))).sort((a, b) => b.c.attempts.length - a.c.attempts.length);
  const s = strugglers[0];
  if (!s || s.c.attempts.length < 2) return undefined;
  return `Hardest fight: ${s.c.id} (${s.e.decision.id}) needed ${s.c.attempts.length} Tirion attempts${s.c.qualified ? ' and made it' : ' and still did not qualify'}.`;
}

function statusOf(e: Evidence, c: Evidence['contenders'][number]): string {
  if (!c.qualified) return cell(outLabel(c));
  return c.id === e.verdict.winner ? 'winner' : 'qualified';
}

function bracketLines(e: Evidence): string[] {
  const lines = [`### ${e.decision.id}: ${e.decision.question}`, '', `Verdict: **${verdictLabel(e.verdict.kind)}**${e.verdict.winner ? ` (${e.verdict.winner})` : ''}`, ''];
  lines.push('| Option | Status | Score | ' + e.scoring.usedCriteria.map((c) => label(c.metric)).join(' | ') + ' |');
  lines.push('|---|---|---|' + e.scoring.usedCriteria.map(() => '---').join('|') + '|');
  for (const c of ranked(e)) {
    const cells = e.scoring.usedCriteria.map((cr) => {
      const ci = c.ci[cr.metric];
      return `${fmt(c.metrics[cr.metric])}${ci ? ` (${fmt(ci.low)}-${fmt(ci.high)})` : ''}`;
    });
    lines.push(`| ${c.id} | ${statusOf(e, c)} | ${scoreOf(e, c.id) === undefined ? '-' : fmt(scoreOf(e, c.id))} | ${cells.join(' | ')} |`);
  }
  lines.push('');
  return lines;
}

export function wentWrong(input: MorningInput): string[] {
  const lines: string[] = [];
  for (const e of input.evidences) {
    for (const c of e.contenders) {
      const failed = c.attempts.filter((a) => a.failure);
      for (const a of failed) lines.push(`- ${e.decision.id}/${c.id} attempt ${a.attempt}: ${(a.failure ?? '').split('\n')[0]}`);
      for (const b of c.benchErrors) lines.push(`- ${e.decision.id}/${c.id} benchmark: ${b}`);
    }
  }
  for (const i of input.incidents) lines.push(`- ${i.at.slice(11, 16)} ${i.text}`);
  return lines.length ? lines : ['- Nothing. Suspicious, but true.'];
}

function pullRequestOf(e: Evidence, id: string, base: string | undefined): string {
  const c = e.contenders.find((x) => x.id === id);
  if (e.decision.project) return `its changes are in reports/${e.runId}/${e.decision.id}/${id}.patch`;
  if (!c?.pullRequest) return c?.branch ?? 'branch not pushed';
  return base ? `${base}/pull/${c.pullRequest}` : `PR #${c.pullRequest}`;
}

export function needsYou(input: MorningInput): string[] {
  const lines: string[] = [];
  const base = input.targetRepoUrl?.replace(/\.git$/, '');
  for (const e of input.evidences) {
    if (e.verdict.kind === 'WINNER' && e.verdict.winner) {
      lines.push(`- Review and approve ${e.verdict.winner} for ${e.decision.id}: ${pullRequestOf(e, e.verdict.winner, base)}. Nothing was merged.`);
    } else if (e.verdict.kind === 'UNCONTESTED' && e.verdict.candidate) {
      lines.push(`- ${e.decision.id}: only ${e.verdict.candidate} qualified (${pullRequestOf(e, e.verdict.candidate, base)}). Accept it as it is, or fix the other options and run again.`);
    } else if (e.verdict.kind === 'TOO_CLOSE_TO_CALL') {
      lines.push(`- Decide ${e.decision.id} yourself: the evidence could not separate the top options (see trade-offs).`);
    } else if (e.verdict.kind === 'INCONCLUSIVE') {
      const ids = e.contenders.filter((c) => c.untested).map((c) => c.id);
      lines.push(`- ${e.decision.id} is still open: ${ids.join(', ')} never got a finished build. Check the model and the time limit, then run it again.`);
    } else {
      lines.push(`- ${e.decision.id} needs a better brief or a bigger budget: no option qualified.`);
    }
  }
  for (const u of input.unfinished) lines.push(`- ${u} did not finish; run \`arena resume ${input.runId}\` to continue it.`);
  return lines;
}

function receipts(input: MorningInput): string[] {
  const lines = ['| Decision | Contender | Sonar gate | Issues | Tirion attempts | Tirion time | Cost |', '|---|---|---|---|---|---|---|'];
  for (const e of input.evidences) {
    for (const c of e.contenders) {
      const secs = c.attempts.reduce((s, a) => s + a.durationSec, 0);
      const cost = c.attempts.reduce((s, a) => s + (a.costUsd ?? 0), 0);
      lines.push(`| ${e.decision.id} | ${c.id} | ${c.gate?.status ?? 'not reached'} | ${c.gate?.issues ?? '-'} | ${c.attempts.length} | ${Math.round(secs / 60)} min | $${cost.toFixed(4)} |`);
    }
  }
  const env = input.evidences[0]?.environment;
  if (env) lines.push('', `Machine: ${env.cpu} x${env.cpus}, ${env.totalMemGb} GB, ${env.os}, Node ${env.node}.`);
  const attempts = input.evidences.reduce((s, e) => s + totalAttempts(e), 0);
  const cost = input.evidences.reduce((s, e) => s + totalCost(e), 0);
  lines.push(`Run ${input.runId}, ${input.startedAt} to ${input.finishedAt}. ${attempts} Tirion attempts, $${cost.toFixed(4)} reported model cost. Log: ${input.logPath}.`);
  return lines;
}

/** The morning report in Markdown. Every number comes from evidence.json or the run log. */
export function renderMorningMarkdown(input: MorningInput): string {
  const winners = input.evidences.filter((e) => e.verdict.kind === 'WINNER');
  const uncontested = input.evidences.filter((e) => e.verdict.kind === 'UNCONTESTED');
  const close = input.evidences.filter((e) => e.verdict.kind === 'TOO_CLOSE_TO_CALL');
  const extras = [mvp(input), upset(input)].filter((x): x is string => x !== undefined);
  return [
    '# Spike Arena morning report',
    '',
    headline(input),
    '',
    ...extras.map((x) => `> ${x}`),
    '',
    '## Bracket',
    '',
    ...input.evidences.flatMap(bracketLines),
    '## Winners, with evidence',
    '',
    ...(winners.length
      ? winners.map((e) => `- **${e.decision.id}**: ${e.verdict.winner}. ${e.verdict.reasons.join('; ')}. ADR: reports/${e.runId}/adr/ADR-${e.decision.id}.md`)
      : ['- None tonight. No winner was declared without evidence.']),
    '',
    ...(uncontested.length
      ? ['## Only one option qualified', '', ...uncontested.map((e) => `- **${e.decision.id}**: ${e.verdict.reasons.join('; ')}. This is not a win.`), '']
      : []),
    '## Too close to call',
    '',
    ...(close.length
      ? close.map((e) => `- **${e.decision.id}**: ${e.verdict.reasons.join('; ')}. To break the tie: more runs on ${label(heaviest(e) ?? 'the heaviest metric')}, or pick on the metric you care about most.`)
      : ['- None.']),
    '',
    '## What went wrong',
    '',
    ...wentWrong(input),
    '',
    '## What this does not measure',
    '',
    ...[...new Set(input.evidences.flatMap((e) => limitsFor(e.decision.seam)))].map((l) => `- ${l}`),
    '',
    '## Needs you',
    '',
    ...needsYou(input),
    '',
    '## Receipts',
    '',
    ...receipts(input),
    '',
  ].join('\n');
}
