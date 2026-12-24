import * as api from './api.js';
import type { Care, Plan } from './api.js';
import { coat } from './card.js';
import { beaver, face, fox, heron, runner, tortoise } from './cast.js';
import { escape, words } from './metrics.js';
import { backdrop } from './scene.js';

const CARES: Record<Care, string> = { speed: 'Speed', size: 'Size', memory: 'Memory', simplicity: 'Simplicity', cleanliness: 'Cleanliness' };
const MAX_OPTIONS = 5;
const DRAFT = 'arena-draft';

const area = (cls: string, value: string, label: string, rows: number): string =>
  `<textarea class="${cls}" rows="${rows}" aria-label="${escape(label)}" spellcheck="false">${escape(value)}</textarea>`;

const spot = (cls: string, x: number, y: number, scale: number, art: string): string => `<g class="${cls}" transform="translate(${x} ${y}) scale(${scale})">${art}</g>`;

const crew = `<svg class="meadow" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice" aria-hidden="true">${backdrop(0)}
  ${spot('referee', 1335, 640, 1, heron)}${spot('judge', 1500, 700, 1, tortoise)}${spot('builder', 1240, 735, 1.15, beaver)}${spot('scout', 250, 745, 2.3, fox)}</svg>`;

/** The first screen: ask, look over the plan, start. */
export class Home {
  private plan: Plan | undefined;
  private quick = true;

  constructor(
    private readonly root: HTMLElement,
    private readonly onReplay: (run: string, decision: string) => void,
  ) {
    root.addEventListener('click', (e) => this.click(e.target as HTMLElement));
    root.addEventListener('submit', (e) => {
      e.preventDefault();
      void (this.plan ? this.start() : this.ask());
    });
    root.addEventListener('input', (e) => this.changed(e.target as HTMLInputElement));
    root.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) this.root.querySelector('form')?.requestSubmit();
    });
    root.addEventListener('dragover', (e) => e.preventDefault());
    root.addEventListener('drop', (e) => void this.drop(e));
  }

  hide(): void {
    this.root.hidden = true;
  }

  async show(error = ''): Promise<void> {
    if (!this.root.hidden && !error) return;
    this.root.hidden = false;
    if (this.plan) return this.showPlan(error);
    const home = await api.home();
    this.showAsk(home ?? { decisions: [], runs: [] }, error);
  }

  // ---------------------------------------------------------------- ask

  private showAsk(home: api.Home, error: string): void {
    const ticket = (attrs: string, title: string, heads: string, note = ''): string => `<button type="button" class="ticket" ${attrs}>${heads}<b>${escape(title)}</b>${note}</button>`;
    const heads = (options: string[]): string => `<span class="heads">${options.slice(0, 4).map((_, i) => face(i)).join('')}</span>`;
    this.root.className = 'asking';
    this.root.innerHTML = `${crew}
      <form class="paper ask">
        <label for="ask">What are you deciding?</label>
        <textarea id="ask" rows="4" placeholder="Papaparse, csv-parse, or write our own?" autofocus>${escape(sessionStorage.getItem(DRAFT) ?? '')}</textarea>
        <p class="error" role="alert">${escape(error)}</p>
        <button class="big">Send the scout</button>
      </form>
      <div class="tickets">
        ${home.decisions.length ? `<h2>Ready to race</h2><div class="strip">${home.decisions.map((d) => ticket(`data-decision="${escape(d.id)}" title="${escape(d.question)}"`, words(d.id.replace(/-/g, ' ')), heads(d.options))).join('')}</div>` : ''}
        ${home.runs.length ? `<h2>Watch again</h2><div class="strip">${home.runs.map((r) => ticket(`data-run="${escape(r.run)}" data-of="${escape(r.decision)}" title="${escape(r.question)}"`, words(r.decision.replace(/-/g, ' ')), '<span class="reel"></span>', `<small>${new Date(r.finishedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</small>`)).join('')}</div>` : ''}
      </div>`;
  }

  private busy(on: boolean): void {
    this.root.toggleAttribute('data-busy', on);
    for (const el of this.root.querySelectorAll<HTMLButtonElement>('button, textarea, input')) el.disabled = on;
  }

  private complain(err: unknown): void {
    this.root.querySelector('.error')!.textContent = err instanceof Error ? err.message : String(err);
  }

  private async ask(): Promise<void> {
    const text = this.root.querySelector<HTMLTextAreaElement>('#ask')!.value;
    this.complain('');
    this.busy(true);
    const button = this.root.querySelector('.big')!;
    button.textContent = 'Scouting';
    try {
      this.plan = await api.scout(text);
      this.showPlan();
    } catch (err) {
      this.complain(err);
      button.textContent = 'Send the scout';
    } finally {
      this.busy(false);
    }
  }

  /** A dropped file becomes text in the box: notes, code, a package.json. */
  private async drop(e: DragEvent): Promise<void> {
    e.preventDefault();
    const box = this.root.querySelector<HTMLTextAreaElement>('#ask');
    if (!box || !e.dataTransfer) return;
    const files = await Promise.all([...e.dataTransfer.files].filter((f) => f.size < 200_000).map(async (f) => `${f.name}:\n${await f.text()}`));
    box.value = [box.value, e.dataTransfer.getData('text'), ...files].filter(Boolean).join('\n\n').slice(0, 12_000);
    sessionStorage.setItem(DRAFT, box.value);
  }

  // ---------------------------------------------------------------- plan

  private showPlan(error = ''): void {
    const p = this.plan!;
    const stand = (o: Plan['options'][number], i: number): string => `<li class="stand" style="--c:${coat(i)}">
      <svg viewBox="-70 -215 150 222" aria-hidden="true">${runner(i, i + 1)}</svg>
      <div class="block"><input data-option="${i}" data-field="name" value="${escape(o.name)}" aria-label="Name of option ${i + 1}" maxlength="40" spellcheck="false">
      <label class="npm">npm <input data-option="${i}" data-field="package" value="${escape(o.package)}" placeholder="none" maxlength="100" spellcheck="false"></label>
      <textarea data-option="${i}" data-field="brief" rows="3" aria-label="How option ${i + 1} is built" maxlength="400">${escape(o.brief)}</textarea></div>
      ${p.options.length > 2 ? `<button type="button" class="close" data-remove="${i}" aria-label="Remove ${escape(o.name)}"></button>` : ''}</li>`;
    this.root.className = 'planning';
    this.root.innerHTML = `<form>
      ${area('question', p.question, 'Question', 2)}
      <ul class="lineup">${p.options.map(stand).join('')}${p.options.length < MAX_OPTIONS ? '<li><button type="button" class="add" data-add aria-label="Add an option">+</button></li>' : ''}</ul>
      <div class="sheets">
        <div class="paper"><h2>Rules</h2>${area('rules', p.rules.join('\n'), 'Rules, one per line', p.rules.length + 2)}</div>
        <div class="paper"><h2>Races</h2>${p.races.map((r, i) => `<label class="race"><input data-race="${i}" data-field="name" value="${escape(r.name)}" maxlength="40" aria-label="Name of race ${i + 1}">${area(`race-what" data-race="${i}" data-field="what`, r.what, `What race ${i + 1} does`, 2)}</label>`).join('')}</div>
        <div class="paper"><h2>What matters</h2>${Object.entries(CARES).map(([care, name]) => `<label class="care">${name}<input type="range" min="0" max="100" data-care="${care}" value="${p.cares[care as Care]}" style="--p:${p.cares[care as Care]}%"></label>`).join('')}</div>
      </div>
      <p class="error" role="alert">${escape(error)}</p>
      <div class="go"><button type="button" class="plain" data-back>Back</button>${this.laps()}<button class="big">Start</button><small>Opens one pull request per option.</small></div>
    </form>`;
    this.root.scrollTop = 0;
  }

  private laps(): string {
    const lap = (quick: boolean, label: string): string => `<label><input type="radio" name="laps" value="${quick}" ${this.quick === quick ? 'checked' : ''}>${label}</label>`;
    return `<fieldset class="laps" aria-label="Benchmark length">${lap(true, 'Quick race')}${lap(false, 'Full race')}</fieldset>`;
  }

  private changed(el: HTMLInputElement): void {
    if (el.id === 'ask') sessionStorage.setItem(DRAFT, el.value);
    if (el.name === 'laps') this.quick = el.value === 'true';
    const p = this.plan;
    if (!p) return;
    const { option, race, care, field } = el.dataset;
    if (care) {
      p.cares[care as Care] = Number(el.value);
      el.style.setProperty('--p', `${el.value}%`);
    }
    if (option) p.options[Number(option)]![field as 'name'] = el.value;
    if (race) p.races[Number(race)]![field as 'name'] = el.value;
    if (el.classList.contains('question')) p.question = el.value;
    if (el.classList.contains('rules')) p.rules = el.value.split('\n').map((r) => r.trim()).filter(Boolean);
  }

  private click(el: HTMLElement): void {
    const button = el.closest<HTMLElement>('button');
    if (!button) return;
    const { decision, run, of, remove } = button.dataset;
    if (run) this.onReplay(run, of!);
    if (decision) this.confirmDecision(button, decision);
    if ('launch' in button.dataset) void this.launch({ decision: button.dataset.launch! });
    if (remove) this.plan!.options.splice(Number(remove), 1);
    if ('add' in button.dataset) this.plan!.options.push({ name: '', brief: '', package: '' });
    if (remove || 'add' in button.dataset) this.showPlan();
    if ('add' in button.dataset) this.root.querySelector<HTMLInputElement>('.stand:nth-last-child(1 of .stand) input')?.focus();
    if ('back' in button.dataset) {
      this.plan = undefined;
      this.root.hidden = true;
      void this.show();
    }
  }

  /** A ready decision needs one more click: starting it spends model credit and opens pull requests. */
  private confirmDecision(ticket: HTMLElement, id: string): void {
    this.root.querySelector('.ready')?.remove();
    const sheet = document.createElement('div');
    sheet.className = 'paper ready';
    sheet.innerHTML = `<h2>${escape(ticket.title)}</h2>${this.laps()}<button type="button" class="big" data-launch="${escape(id)}">Start</button><small>Opens one pull request per option.</small>`;
    this.root.querySelector('.ask')!.after(sheet);
    sheet.querySelector<HTMLElement>('.big')!.focus();
  }

  private async launch(what: { plan: Plan } | { decision: string }): Promise<void> {
    this.complain('');
    this.busy(true);
    try {
      await api.start(what, this.quick);
      this.plan = undefined;
      sessionStorage.removeItem(DRAFT);
    } catch (err) {
      this.complain(err);
    } finally {
      this.busy(false);
    }
  }

  private start(): Promise<void> {
    return this.launch({ plan: this.plan! });
  }
}
