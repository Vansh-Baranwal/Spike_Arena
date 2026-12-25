import { describe } from './card.js';
import { takeHome } from './takehome.js';
import type { RunData } from './data.js';
import { escape, metric, score } from './metrics.js';
import { Scene } from './scene.js';
import { buildTimeline, type Timeline } from './timeline.js';

const $ = <T extends Element>(id: string): T => document.getElementById(id) as unknown as T;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

export interface ShowOptions {
  /** More events may still come. */
  live?: boolean;
  /** Start paused at this second. */
  at?: number;
}

/** Plays one run: a finished one like a film, a live one as it happens. */
export class Player {
  private readonly svg = $<SVGSVGElement>('scene');
  private readonly seek = $<HTMLInputElement>('seek');
  private readonly playButton = $<HTMLButtonElement>('play');
  private readonly liveButton = $<HTMLButtonElement>('live');
  private readonly speedButton = $<HTMLButtonElement>('speed');
  private readonly form = $<HTMLFormElement>('weights');
  private readonly card = $<HTMLElement>('card');
  private readonly marks = $<HTMLElement>('marks');

  private run?: RunData;
  private tl!: Timeline;
  private scene!: Scene;
  private holds = new Map<number, number>();
  private weights: Record<string, number> = {};
  private scores: number[] = [];
  private live = false;
  private playing = false;
  private t = 0;
  private speed = 1;
  private before = 0;
  private queued = 0;
  private opener: SVGElement | undefined;

  constructor() {
    this.playButton.addEventListener('click', () => this.toggle());
    this.seek.addEventListener('input', () => this.jump((Number(this.seek.value) / 1000) * this.length));
    this.liveButton.addEventListener('click', () => {
      this.playing = true;
      this.jump(this.tl.end);
    });
    this.speedButton.addEventListener('click', () => {
      this.speed = this.speed === 1 ? 2 : this.speed === 2 ? 4 : 1;
      this.speedButton.textContent = `${this.speed}×`;
    });
    this.marks.addEventListener('click', (e) => {
      const at = (e.target as HTMLElement).dataset.t;
      if (at) this.jump(Number(at));
    });
    this.form.addEventListener('input', () => this.readWeights());
    this.form.addEventListener('reset', () => setTimeout(() => this.readWeights()));
    this.form.addEventListener('submit', (e) => e.preventDefault());
    this.listenForClicks();
    new ResizeObserver(() => this.resize()).observe(this.svg);
  }

  /** Shows a run. The same run with more events simply carries on. */
  show(run: RunData, { live = false, at }: ShowOptions = {}): void {
    const same = this.run?.runId === run.runId && this.run.decision === run.decision;
    if (same && !at && this.live) return this.extend(run, live);
    this.run = run;
    this.live = live;
    this.holds = new Map();
    this.tl = buildTimeline(run, this.holds);
    this.scene = new Scene(this.svg, run, this.tl);
    this.scene.setup(undefined);
    this.close();
    $('question').textContent = run.question;
    this.fillWeights();
    this.fillMarks();
    this.t = at ?? (live || calm ? this.tl.end : 0);
    this.playing = at === undefined && (live || !calm);
    this.resize();
    this.jump(this.t);
  }

  /** The course before the run: contenders wait while the scout sets up. */
  prepare(run: RunData, step: string): void {
    if (this.run !== undefined && this.run.runId === run.runId) return this.scene.setup(step);
    this.show(run, { at: 0 });
    this.live = true;
    this.scene.setup(step);
    this.frame();
  }

  hide(): void {
    this.playing = false;
    this.live = false;
    delete this.run;
    this.close();
  }

  open(who: string): void {
    const el = this.svg.querySelector<SVGElement>(`[data-who="${CSS.escape(who)}"]`);
    if (el) this.openCard(el);
  }

  private extend(run: RunData, live: boolean): void {
    const known = this.run!.events.length;
    const settled = this.run!.verdict.kind !== run.verdict.kind;
    // news that came after everything was played starts now, not in the past
    if (run.events.length > known && this.t > this.tl.end) this.holds.set(known, this.t);
    this.run = run;
    this.live = live;
    this.tl = buildTimeline(run, this.holds);
    this.scene.update(run, this.tl);
    if (settled) this.fillWeights();
    this.fillMarks();
    this.frame();
    this.wake();
  }

  /** The seek bar's whole length; a live run grows while it waits. */
  private get length(): number {
    return this.live ? Math.max(this.tl.end, this.t) : this.tl.end;
  }

  // nothing runs while the replay is still
  private wake(): void {
    this.queued ||= requestAnimationFrame((now) => this.tick(now));
  }

  private tick(now: number): void {
    this.queued = 0;
    if (!this.run) return;
    const waiting = this.t >= this.tl.end;
    if (this.playing) this.t += Math.min(0.1, (now - this.before) / 1000) * (waiting ? 1 : this.speed);
    this.before = now;
    if (!this.live && this.t >= this.tl.end) {
      this.t = this.tl.end;
      this.playing = false;
    }
    this.frame();
    if (this.scene.draw(this.t, this.scores) || this.playing) this.wake();
  }

  /** The controls around the picture. */
  private frame(): void {
    const p = Math.round((this.t / (this.length || 1)) * 1000);
    if (Number(this.seek.value) !== p) this.seek.value = String(p);
    this.seek.style.setProperty('--p', `${p / 10}%`);
    this.marks.style.setProperty('--end', String(this.length || 1));
    const mode = this.playing ? 'pause' : this.t >= this.tl.end && !this.live ? 'again' : 'play';
    if (this.playButton.dataset.mode !== mode) {
      this.playButton.dataset.mode = mode;
      this.playButton.ariaLabel = { pause: 'Pause', again: 'Play again', play: 'Play' }[mode];
    }
    this.liveButton.hidden = !this.live;
    this.liveButton.dataset.now = String(this.playing && this.t >= this.tl.end - 0.5);
    this.form.hidden = this.t < this.tl.verdict || this.run!.contenders.filter((c) => c.qualified).length < 2;
  }

  private jump(to: number): void {
    if (!this.run) return;
    this.t = Math.max(0, Math.min(this.length, to));
    this.frame();
    this.scene.draw(this.t, this.scores, true);
    this.before = performance.now();
    this.wake();
  }

  private toggle(): void {
    if (!this.run) return;
    if (!this.playing && !this.live && this.t >= this.tl.end) this.t = 0;
    this.playing = !this.playing;
    this.before = performance.now();
    this.frame();
    this.wake();
  }

  private resize(): void {
    if (!this.run) return;
    const box = this.svg.getBoundingClientRect();
    if (box.height === 0) return;
    this.scene.resize(box.width, box.height);
    this.scene.draw(this.t, this.scores, true);
    this.spaceMarks();
  }

  private fillMarks(): void {
    this.marks.innerHTML = this.tl.marks.map((m) => `<button type="button" title="${escape(m.label)}" data-t="${m.t}" style="--t:${m.t}">${escape(m.label)}</button>`).join('');
    this.frame();
    this.spaceMarks();
  }

  /** A label that would run into the next mark is left out; the mark itself stays. */
  private spaceMarks(): void {
    const marks = [...this.marks.children] as HTMLElement[];
    for (const m of marks) m.classList.remove('tight');
    const tight = marks.filter((m, i) => marks[i + 1] && m.offsetLeft + m.offsetWidth + 4 > marks[i + 1]!.offsetLeft);
    for (const m of tight) m.classList.add('tight');
  }

  private fillWeights(): void {
    this.form.innerHTML = `<h2>What matters to you?</h2>${this.run!.criteria
      .map(({ metric: m, weight }) => `<label for="w-${m}">${metric(m).name}<input id="w-${m}" name="${m}" type="range" min="0" max="100" value="${weight}"></label>`)
      .join('')}<button type="reset">Judge's weights</button>`;
    this.readWeights();
  }

  private readWeights(): void {
    for (const input of this.form.querySelectorAll('input')) {
      this.weights[input.name] = Number(input.value);
      input.style.setProperty('--p', `${input.value}%`);
    }
    this.scores = score(this.run!, this.weights);
    this.wake();
  }

  private listenForClicks(): void {
    const target = (e: Event): SVGElement | null => (e.target as Element).closest<SVGElement>('[data-who]');
    this.svg.addEventListener('click', (e) => {
      const el = target(e);
      if (el) this.openCard(el);
      else this.close();
    });
    this.svg.addEventListener('keydown', (e) => {
      const el = target(e);
      if (!el || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      this.openCard(el);
    });
    this.card.addEventListener('click', (e) => {
      if (this.run) void takeHome(e.target as HTMLElement, this.run);
      if ((e.target as Element).closest('.close')) this.close();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.close();
      if (e.key !== ' ' || e.target !== document.body) return;
      e.preventDefault();
      this.toggle();
    });
  }

  private openCard(el: SVGElement): void {
    this.opener = el;
    this.card.innerHTML = `<button class="close" type="button" aria-label="Close"></button>${describe(this.run!, el.dataset.who!)}`;
    this.card.hidden = false;
    this.card.querySelector('button')!.focus({ preventScroll: true });
    el.classList.remove('poked');
    void el.getBoundingClientRect();
    el.classList.add('poked');
  }

  private close(): void {
    if (this.card.hidden) return;
    this.card.hidden = true;
    this.opener?.focus();
    this.opener = undefined;
  }
}
