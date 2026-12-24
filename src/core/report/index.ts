export type { Evidence, ContenderEvidence, AttemptEvidence } from './evidence.js';
export { renderAdr } from './adr.js';
export { renderMorningMarkdown, headline, mvp, upset, wentWrong, needsYou } from './morning.js';
export type { Incident, MorningInput } from './morning.js';
export { renderMorningHtml } from './html.js';
export { fmt, escapeHtml, limitsFor } from './format.js';

import type { Incident } from './morning.js';

const INCIDENT = /(RESUMED|PROCESS_STOPPED|RESTART|LOCK_TAKEOVER|DISQUALIFIED|NOT_TESTED|FAILED|STOPPED|ERROR)/;

/** Picks crash, resume and failure lines out of a run log ("<iso time> <component> <message>"). */
export function incidentsFromLog(log: string): Incident[] {
  const out: Incident[] = [];
  for (const line of log.split(/\r?\n/)) {
    if (!INCIDENT.test(line)) continue;
    const [at, ...rest] = line.split(' ');
    if (!at || rest.length === 0) continue;
    out.push({ at, text: rest.join(' ').replace(/\s+/g, ' ').trim() });
  }
  return out;
}
