import { COATS } from './cast.js';
import type { Contender, RunData } from './data.js';
import { escape, metric, ms, words } from './metrics.js';

export const coat = (i: number): string => COATS[i % COATS.length]![0];

/** Bars share one scale, so their lengths can be compared. */
function bars(run: RunData, value: (c: Contender) => number | undefined, show: (v: number) => string, me = -1): string {
  const max = Math.max(...run.contenders.map((c) => value(c) ?? 0)) || 1;
  return `<ul class="bars">${run.contenders
    .map((c, i) => {
      const v = value(c);
      if (v === undefined) return '';
      return `<li class="${me === i || me < 0 ? '' : 'dim'}"><span>${escape(c.name)}</span><i style="width:${Math.max(1.5, (v / max) * 100)}%;background:${coat(i)}"></i><b>${escape(show(v))}</b></li>`;
    })
    .join('')}</ul>`;
}

const minutes = (s: number): string => (s < 90 ? `${s} s` : `${(s / 60).toFixed(1)} min`);

export function describe(run: RunData, id: string): string {
  const rules = run.events.find((e) => e.type === 'rules_locked');
  switch (id) {
    case 'referee':
      return `<h2>Referee</h2><p>Locks the tests before anyone starts.</p>${rules?.type === 'rules_locked' ? `<p class="seal">${escape(rules.sha)}</p>` : ''}`;
    case 'builder':
      return `<h2>Tirion</h2><p>Writes the code for every option.</p>${bars(run, (c) => c.attempts.reduce((s, a) => s + a.seconds, 0), minutes)}`;
    case 'gate':
      return `<h2>SonarQube gate</h2><h3>Issues</h3>${bars(run, (c) => c.issues, String)}<h3>Test coverage</h3>${bars(run, (c) => c.coverage, (v) => `${v}%`)}`;
    case 'judge':
      return `<h2>Judge</h2>${Object.keys(run.contenders.find((c) => c.qualified)?.laps ?? {}).map((s) => `<h3>${escape(words(s))}</h3>${bars(run, (c) => c.laps[s], ms)}`).join('')}`;
    case 'historian':
      return `<h2>Historian</h2><p class="verdict">${escape(words(run.verdict.kind.toLowerCase()))}${run.verdict.pick ? `: ${escape(run.verdict.pick)}` : ''}</p><p>${new Date(run.finishedAt).toLocaleDateString(undefined, { dateStyle: 'long' })}</p>`;
    case 'scout':
      return '<h2>Scout</h2><p>Turns the question into rules, tests and races.</p>';
    default: {
      const i = Number(id);
      const c = run.contenders[i]!;
      const failures = c.attempts.filter((a) => a.failure).map((a) => `<li>${escape(a.failure)}</li>`).join('');
      return `<h2 style="--c:${coat(i)}"><em>${i + 1}</em>${escape(c.name)}</h2>
        ${c.qualified || !c.reason ? '' : `<p>${c.tested ? 'Out' : 'Not tested'}: ${escape(c.reason)}</p>`}
        ${run.criteria.filter(({ metric: m }) => c.metrics[m] !== undefined).map(({ metric: m }) => `<h3>${metric(m).name}</h3>${bars(run, (x) => x.metrics[m], metric(m).show, i)}`).join('')}
        ${failures ? `<ul class="fails">${failures}</ul>` : ''}
        ${c.code ? `<details><summary>Code</summary><pre tabindex="0">${escape(c.code)}</pre></details>` : ''}
        ${/^https:\/\//.test(c.pullRequest) ? `<a href="${escape(c.pullRequest)}" target="_blank" rel="noreferrer">Pull request</a>` : ''}`;
    }
  }
}
