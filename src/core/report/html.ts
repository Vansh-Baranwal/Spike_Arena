import type { ContenderEvidence, Evidence } from './evidence.js';
import { escapeHtml as h, fmt, label, outLabel, ranked, scoreOf, verdictLabel } from './format.js';
import { headline, mvp, upset, type MorningInput } from './morning.js';

const CSS = `
body{font:15px/1.45 system-ui,Segoe UI,sans-serif;margin:0;background:#0f1420;color:#e8ecf3}
main{max-width:1100px;margin:0 auto;padding:28px}
h1{margin:0 0 6px;font-size:26px}h2{margin:28px 0 10px;font-size:18px;color:#9fb3d9}
.lead{font-size:17px}.note{color:#a9b4c7}.quip{background:#182033;border-left:3px solid #f5c542;padding:8px 12px;margin:6px 0}
.decision{background:#151c2c;border:1px solid #243049;border-radius:10px;padding:14px 16px;margin:12px 0}
.decision h3{margin:0 0 4px;font-size:16px}.badge{display:inline-block;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:600}
.WINNER{background:#1f6f43}.TOO_CLOSE_TO_CALL{background:#7a5c12}.NO_QUALIFIED_OPTION{background:#7a2330}.UNCONTESTED{background:#2b5c8a}.INCONCLUSIVE{background:#4a5470}
.row{display:flex;gap:10px;flex-wrap:wrap;margin-top:10px}
.card{flex:1 1 220px;background:#1b2438;border:1px solid #2b3956;border-radius:8px;padding:10px}
.card.win{border-color:#3fbf7f}.card.dq{opacity:.75;border-style:dashed}
.bar{height:8px;background:#26324c;border-radius:4px;overflow:hidden;margin:6px 0}.bar i{display:block;height:100%;background:#4f8cff}
.card.win .bar i{background:#3fbf7f}small{color:#a9b4c7}ul{margin:6px 0 0 18px;padding:0}li{margin:3px 0}
`;

function card(e: Evidence, c: ContenderEvidence): string {
  const score = scoreOf(e, c.id);
  const win = c.id === e.verdict.winner;
  const cls = c.qualified ? (win ? 'card win' : 'card') : 'card dq';
  const metrics = e.scoring.usedCriteria
    .map((cr) => {
      const ci = c.ci[cr.metric];
      return `<li>${h(label(cr.metric))}: <b>${fmt(c.metrics[cr.metric])}</b>${ci ? ` <small>[${fmt(ci.low)}..${fmt(ci.high)}]</small>` : ''}</li>`;
    })
    .join('');
  const scoreBar =
    score === undefined
      ? '<small>qualified, not compared</small>'
      : `<div class="bar"><i style="width:${Math.max(2, Math.min(100, score)).toFixed(1)}%"></i></div><small>score ${fmt(score)}/100</small>`;
  const body = c.qualified ? `${scoreBar}<ul>${metrics}</ul>` : `<small>${h(outLabel(c))}</small>`;
  const gate = c.gate ? `<small>Sonar gate ${h(c.gate.status)}, ${c.gate.issues} issue(s), ${c.attempts.length} Tirion attempt(s)</small>` : `<small>${c.attempts.length} Tirion attempt(s)</small>`;
  return `<div class="${cls}"><b>${win ? '&#x1F451; ' : ''}${h(c.id)}</b><br>${body}<br>${gate}</div>`;
}

function decisionBlock(e: Evidence): string {
  const cards = ranked(e)
    .map((c) => card(e, c))
    .join('');
  return `<section class="decision"><h3>${h(e.decision.id)}: ${h(e.decision.question)}</h3>
<span class="badge ${e.verdict.kind}">${verdictLabel(e.verdict.kind)}${e.verdict.winner ? `: ${h(e.verdict.winner)}` : ''}</span>
<div class="note">${h(e.verdict.reasons.join('; '))}</div><div class="row">${cards}</div></section>`;
}

/** One self-contained page (no external requests): headline, bracket, what went wrong, needs you. */
export function renderMorningHtml(input: MorningInput, sections: { wentWrong: string[]; needsYou: string[] }): string {
  const quips = [mvp(input), upset(input)].filter((x): x is string => x !== undefined).map((q) => `<div class="quip">${h(q)}</div>`).join('');
  const list = (items: string[]): string => `<ul>${items.map((i) => `<li>${h(i.replace(/^- /, ''))}</li>`).join('')}</ul>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Spike Arena morning report ${h(input.runId)}</title><style>${CSS}</style></head><body><main>
<h1>Spike Arena morning report</h1><div class="lead">${h(headline(input))}</div>${quips}
<h2>Bracket</h2>${input.evidences.map(decisionBlock).join('')}
<h2>What went wrong</h2>${list(sections.wentWrong)}
<h2>Needs you</h2>${list(sections.needsYou)}
<p class="note">Run ${h(input.runId)}, ${h(input.startedAt)} to ${h(input.finishedAt)}. Every number on this page comes from evidence.json. Log: ${h(input.logPath)}.</p>
</main></body></html>
`;
}
