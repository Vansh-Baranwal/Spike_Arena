import '@fontsource-variable/grandstander/index.css';
import '@fontsource/atkinson-hyperlegible/latin-400.css';
import '@fontsource/atkinson-hyperlegible/latin-700.css';
import './style.css';
import './home.css';
import * as api from './api.js';
import type { RunData } from './data.js';
import { Home } from './home.js';
import { Player } from './player.js';
import { Welcome } from './welcome.js';
import './welcome.css';

const params = new URLSearchParams(location.search);
const $ = (id: string): HTMLElement => document.getElementById(id)!;
const DEMO = 'day-20261224-2159-dates';

/** The public site has no engine: it plays a recorded run. */
async function playRecorded(player: Player): Promise<void> {
  const name = params.get('run') ?? DEMO;
  const res = await fetch(`./runs/${encodeURIComponent(name)}.json`);
  if (!res.ok) throw new Error(`Run "${name}" was not found.`);
  player.show((await res.json()) as RunData, params.has('t') ? { at: Number(params.get('t')) } : {});
  if (params.has('who')) player.open(params.get('who')!);
}

/** The field with the planned contenders on it, before the engine has started. */
function waitingField(plan: api.Plan): RunData {
  return {
    runId: 'course', decision: plan.question, question: plan.question, finishedAt: '', criteria: [], verdict: { kind: 'PENDING' }, events: [],
    contenders: plan.options.map((o, i) => ({ id: `${i}`, name: o.name, qualified: false, tested: true, reason: '', pullRequest: '', attempts: [], metrics: {}, marks: {}, laps: {}, code: '' })),
  };
}

/** Sign in, key, star: once, before the first contest. */
async function welcome(): Promise<void> {
  const account = await api.account();
  if (account.welcomed) return;
  await new Welcome($('welcome')).run(account, params.get('problem') ?? '');
}

function runApp(player: Player): void {
  const home = new Home($('home'), (run, decision) => {
    void api.replay(run, decision).then((data) => {
      home.hide();
      player.show(data);
    });
  });
  $('settings').hidden = false;
  $('settings').addEventListener('click', () => void api.account().then((a) => new Welcome($('welcome')).run(a, '', true)));
  $('home-button').hidden = false;
  $('home-button').addEventListener('click', () => {
    player.hide();
    void home.show();
  });
  $('stop').addEventListener('click', () => {
    if (confirm('Stop this run? Starting the same decision again continues it.')) void api.stop();
  });
  api.follow((s) => {
    $('stop').hidden = !(s.stage === 'running' && s.canStop);
    document.body.dataset.stage = s.stage;
    if (s.stage === 'course') {
      home.hide();
      player.prepare(waitingField(s.plan), s.step);
    } else if (s.stage === 'running' || s.stage === 'done') {
      home.hide();
      if (s.run) player.show(s.run, { live: s.stage === 'running' });
      else $('question').textContent = 'Getting ready';
    } else if (s.stage === 'idle') {
      player.hide();
      void home.show(s.error);
    }
  });
}

async function start(): Promise<void> {
  const player = new Player();
  if (!params.has('run') && (await api.home())) {
    await welcome();
    history.replaceState(null, '', location.pathname);
    runApp(player);
  }
  else await playRecorded(player);
}

start().catch((err: unknown) => {
  $('question').textContent = err instanceof Error ? err.message : 'The replay could not be loaded.';
});
