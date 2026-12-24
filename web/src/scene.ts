import { beaver, COATS, fox, heron, mole, ruleBook, runner, tortoise } from './cast.js';
import type { RunData } from './data.js';
import { escape, ms, words } from './metrics.js';
import { active, laneGap, laneScale, laneY, PODIUM, podiumGap, podiumX, sample, X, type Pose, type Timeline } from './timeline.js';

const INK = '#23202b';
const GROUND = 806;
const ol = `stroke="${INK}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round"`;
const VERDICT: Record<string, string[]> = {
  WINNER: ['Winner!'],
  TOO_CLOSE_TO_CALL: ['Too', 'close'],
  UNCONTESTED: ['Only', 'one'],
  NO_QUALIFIED_OPTION: ['No one'],
  INCONCLUSIVE: ['Try', 'again'],
};


const tree = (x: number, y: number, s: number, c: string, d: string): string =>
  `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-6 0V-40H6V0Z" fill="#7d5334"/><path d="M0 -150C-34 -150 -58 -112 -50 -78C-62 -50 -30 -26 0 -32C32 -24 60 -48 50 -78C58 -112 34 -150 0 -150Z" fill="${c}"/><path d="M0 -32C32 -24 60 -48 50 -78C58 -112 34 -150 0 -150C22 -124 30 -66 0 -32Z" fill="${d}"/></g>`;

const cloud = (x: number, y: number, s: number): string =>
  `<path transform="translate(${x} ${y}) scale(${s})" d="M-70 20C-92 18 -92 -12 -66 -12C-64 -42 -22 -48 -10 -24C6 -44 42 -34 40 -8C68 -12 74 20 50 20Z" fill="#fff"/>`;

function bunting(): string {
  let flags = '';
  for (let i = 0; i < 30; i++) {
    const p = (i % 15) / 14;
    const x = -360 + Math.floor(i / 15) * 1160 + p * 1100;
    const y = -6 + 4 * 52 * p * (1 - p);
    flags += `<path class="flag" style="transform-origin:${x}px ${y}px;animation-delay:${-i * 0.23}s" d="M${x - 17} ${y}L${x + 17} ${y}L${x} ${y + 38}Z" fill="${['#ff5b3c', '#fff', '#3f62e8', '#ffc22e'][i % 4]}" ${ol} stroke-width="4"/>`;
  }
  return `<path d="M-360 -6Q190 98 740 -6M800 -6Q1350 98 1900 -6" fill="none" ${ol} stroke-width="4"/>${flags}`;
}

export function backdrop(n: number): string {
  const top = laneY(0, n) + 44 - laneGap(n);
  const lanes = Array.from({ length: n && n + 1 }, (_, i) => `<path d="M-700 ${top + i * laneGap(n)}H2300" stroke="#fff" stroke-width="7" opacity=".9"/>`).join('');
  let stripes = '';
  for (let i = 0; i < 16; i += 2) stripes += `<path d="M${-720 + i * 190} 346h190l-100 1154h-190Z" fill="#79c465"/>`;
  return `<path d="M-700 -400H2300V400H-700Z" fill="#a5dcf0"/>
    <circle cx="1180" cy="150" r="62" fill="#ffe27a"/>
    <g class="clouds">${cloud(720, 210, 1.1)}${cloud(1560, 90, 1.4)}${cloud(60, 250, 0.8)}</g>
    <path d="M-700 330C-420 200 -200 250 40 290C260 200 520 180 760 270C980 190 1260 210 1480 280C1720 200 2000 230 2300 300V420H-700Z" fill="#8fd3a4"/>
    <path d="M-700 360C-300 280 60 330 420 330C760 280 1100 330 1420 320C1760 290 2060 320 2300 340V460H-700Z" fill="#5fb572"/>
    ${tree(430, 356, 0.8, '#3f9a5c', '#2f7f4a')}${tree(520, 362, 1.05, '#4aa865', '#378a51')}${tree(1010, 356, 0.95, '#3f9a5c', '#2f7f4a')}${tree(1600, 366, 1.3, '#4aa865', '#378a51')}${tree(-90, 366, 1.3, '#4aa865', '#378a51')}
    <path d="M-700 346H2300V1500H-700Z" fill="#6dbb5a"/>${stripes}${lanes}${bunting()}`;
}

const bench = (y: number, i: number, k: number): string => `<g transform="translate(${X.bench} ${y}) scale(${k})">
  <ellipse cx="0" cy="3" rx="62" ry="8" fill="#2f6a35" opacity=".35"/><path d="M-44 0V-34M44 0V-34" ${ol} stroke-width="11"/><path d="M-58 -46H58V-32H-58Z" fill="#d99a5b" ${ol}/>
  <g class="bricks" data-bricks="${i}">${[0, 1, 2, 3, 4, 5].map((k) => `<path class="brick" d="M${-46 + (k % 3) * 31 + (k > 2 ? 8 : 0)} ${k > 2 ? -86 : -66}h28v18h-28Z" fill="${COATS[i % COATS.length]![k % 2 ? 2 : 0]}" ${ol} stroke-width="4"/>`).join('')}</g></g>`;

const HURDLE_NAMES = ['types', 'tests', 'hidden'];
const hurdle = (x: number, y: number, h: number, i: number, k: number): string => `<g transform="translate(${x} ${y}) scale(${k})"><g class="hurdle" data-hurdle="${i}-${h}">
  <path d="M-38 0H-14M14 0H38M-26 0V-56M26 0V-56" ${ol} stroke-width="8"/><path d="M-46 -72H46V-44H-46Z" fill="${h === 2 ? '#23202b' : '#fff'}" ${ol}/>
  <text y="-51" text-anchor="middle" class="tag" fill="${h === 2 ? '#fff' : INK}">${HURDLE_NAMES[h]}</text></g></g>`;

const arm = (y: number, i: number, k: number): string => `<g transform="translate(${X.gate} ${y}) scale(${k})"><path d="M-12 0V-66H12V0Z" fill="#3f62e8" ${ol}/><circle class="lamp" data-lamp="${i}" cy="-50" r="6" fill="#ff5b3c"/>
  <g class="barrier" data-barrier="${i}"><path d="M0 -36L0 34" ${ol} stroke-width="17"/><path d="M0 -36L0 34" stroke="#fff" stroke-width="8" stroke-linecap="round"/><path d="M0 -36L0 34" stroke="#ff5b3c" stroke-width="8" stroke-dasharray="12 14"/></g></g>`;

const booth = `<g class="who" tabindex="0" role="button" aria-label="Quality gate" data-who="gate" transform="translate(${X.gate} 392)"><ellipse cx="0" cy="3" rx="66" ry="8" fill="#2f6a35" opacity=".35"/>
  <path d="M-46 0V-104H46V0Z" fill="#fff" ${ol}/><path d="M-30 -88H30V-48H-30Z" fill="#a5dcf0" ${ol}/><path d="M-46 -34H46M-46 -18H46" stroke="#3f62e8" stroke-width="7"/><path d="M-60 -104L-46 -134H46L60 -104Z" fill="#3f62e8" ${ol}/>
  <g transform="translate(0 -160)"><circle r="22" fill="#fff" ${ol}/><path d="M-10 0l7 8L11 -8" fill="none" stroke="#1f9d57" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></g></g>`;

const who = (id: string, label: string, x: number, y: number, art: string, scale = 1): string =>
  `<g class="who ${id}" data-who="${id}" tabindex="0" role="button" aria-label="${escape(label)}" transform="translate(${x} ${y}) scale(${scale})">${art}</g>`;

/** Where the scout stands while each part of the course is put up. */
const SETUP: Record<string, number> = { writing: 420, types: X.hurdles[0]!, tests: X.hurdles[1]!, hidden: X.hurdles[2]!, races: X.finish - 40, ready: X.finish + 60 };
const SETUP_ORDER = Object.keys(SETUP);

/** A finished build lays its bricks evenly; one that is still going adds one now and then and keeps the last for the end. */
function bricksLaid(job: { t0: number; t1: number }, t: number): number {
  if (job.t1 === Infinity) return Math.min(5, 1 + Math.floor((t - job.t0) / 15));
  return Math.min(6, Math.ceil(((t - job.t0) / (job.t1 - job.t0)) * 6));
}

export class Scene {
  private readonly runners: SVGGElement[];
  private readonly heights: number[];
  private readonly last = new Map<Element, string>();
  private readonly pick = (sel: string): SVGGElement => this.svg.querySelector<SVGGElement>(sel)!;
  private camera = 800;
  private span = 1600;
  private zoom = 1;
  private lift = 0;

  constructor(
    private readonly svg: SVGSVGElement,
    private run: RunData,
    private tl: Timeline,
  ) {
    const n = run.contenders.length;
    const ys = run.contenders.map((_, i) => laneY(i, n));
    const k = laneScale(n);
    const gap = laneGap(n);
    const top = ys[0]! + 44 - gap;
    this.heights = run.contenders.map(() => 0);
    svg.innerHTML = `${backdrop(n)}
      <g class="finish"><path d="M${X.finish} ${top}h32v${gap * n}h-32Z" fill="#fff"/><path d="M${X.finish + 8} ${top}v${gap * n}" stroke="${INK}" stroke-width="16" stroke-dasharray="16"/><path d="M${X.finish + 24} ${top + 16}v${gap * n - 16}" stroke="${INK}" stroke-width="16" stroke-dasharray="16"/></g>
      ${who('referee', 'Referee', 60, 378, heron)}<g class="book" transform="translate(180 378)">${ruleBook}</g>
      <g class="course">${booth}</g>
      ${who('judge', 'Judge', 1392, 520, tortoise, 1.05)}${who('historian', 'Historian', 1452, 790, mole)}
      <g class="board"><path d="M610 376V278M910 376V278" ${ol} stroke-width="11"/><path d="M566 214H954V296H566Z" fill="#fff" ${ol}/><text x="${PODIUM}" y="268" text-anchor="middle"></text></g>
      <g class="course lanes">${ys.map((y, i) => `<text class="chalk" x="24" y="${y + 34}" style="font-size:${Math.max(13, Math.min(24, 180 / run.contenders[i]!.name.length))}px">${escape(run.contenders[i]!.name)}</text>${bench(y, i, k)}${X.hurdles.map((x, h) => hurdle(x, y, h, i, k)).join('')}${arm(y, i, k)}`).join('')}</g>
      ${who('builder', 'Tirion, the builder', X.builder, ys[0]!, beaver, k)}
      ${who('scout', 'Scout', SETUP.writing!, 446, fox)}
      <g class="podium"></g>
      ${run.contenders.map((c, i) => `<g class="who runner" data-runner="${i}" data-who="${i}" tabindex="0" role="button" aria-label="${escape(c.name)}">${runner(i, i + 1)}<g class="time"><path d="M-168 -78H-66V-40H-168Z" fill="#fff" ${ol} stroke-width="4"/><text x="-117" y="-51" text-anchor="middle"></text></g></g>`).join('')}
      <g class="confetti">${Array.from({ length: 34 }, (_, i) => `<path style="--x:${((i * 97) % 760) - 380}px;--r:${(i * 131) % 720}deg;animation-delay:${(i % 7) * 0.07}s" d="M${800 + ((i * 53) % 60)} 250h14v9h-14Z" fill="${COATS[i % 5]![0]}"/>`).join('')}</g>`;
    this.runners = [...svg.querySelectorAll<SVGGElement>('[data-runner]')];
    this.showVerdict();
  }

  /** New events of the same run: the field stays, only the outcome can change. */
  update(run: RunData, tl: Timeline): void {
    const before = this.run.verdict.kind;
    this.run = run;
    this.tl = tl;
    if (run.verdict.kind !== before) this.showVerdict();
  }

  /** Shows the scout putting up the course, before a run exists. */
  setup(step: string | undefined): void {
    if (step === undefined) return this.svg.removeAttribute('data-setup');
    this.set(this.svg, 'data-setup', String(SETUP_ORDER.indexOf(step)));
    this.pick('.scout').style.transform = `translate(${SETUP[step] ?? 420}px, 446px)`;
  }

  private showVerdict(): void {
    const { run } = this;
    const slots = run.contenders.flatMap((c, i) => (c.qualified ? [i] : []));
    const wide = Math.min(82, podiumGap(slots.length) * 0.43);
    this.pick('.podium').innerHTML = `${slots.map((c, s) => `<g data-step="${c}" transform="translate(${podiumX(s, slots.length)} ${GROUND})"><path class="front" d="M${-wide} 0H${wide}V360H${-wide}Z" fill="${COATS[c % COATS.length]![0]}" ${ol}/><path d="M${-wide} 0H${wide}V38H${-wide}Z" fill="#fff" ${ol}/><text class="step-name" y="27" text-anchor="middle" style="font-size:${Math.min(23, (wide * 3) / run.contenders[c]!.name.length)}px">${escape(run.contenders[c]!.name)}</text><text class="score" y="86" text-anchor="middle"></text></g>`).join('')}<path class="turf" d="M-700 ${GROUND + 4}H2300V1500H-700Z" fill="#6dbb5a"/>`;
    const lines = VERDICT[run.verdict.kind] ?? ['Done'];
    this.pick('.paddle-text').style.fontSize = `${Math.min(23, 122 / Math.max(...lines.map((l) => l.length)))}px`;
    this.pick('.paddle-text').innerHTML = lines.map((l, i) => `<tspan x="-6" dy="${i ? 24 : lines.length > 1 ? -19 : -8}">${l}</tspan>`).join('');
  }

  private set(el: Element, name: string, value: string): void {
    const key = `${name}:${value}`;
    if (name === 'transform') {
      if (this.last.get(el) === key) return;
      this.last.set(el, key);
    }
    if (el.getAttribute(name) !== value) el.setAttribute(name, value);
  }

  resize(width: number, height: number): void {
    this.span = (900 * width) / Math.max(1, height);
  }

  /** Narrow screens cannot show the whole field, so the view follows the action. */
  private frame(focus: number, width: number, lift: number, snap: boolean): boolean {
    const whole = this.span >= 1560;
    const zoom = whole ? 1 : Math.max(1, Math.min(1.7, width / this.span));
    const half = (this.span * zoom) / 2;
    const target = whole || half >= 800 ? 800 : Math.min(1600 - half, Math.max(half, focus));
    const near = (from: number, to: number, enough: number): number => (snap || Math.abs(to - from) < enough ? to : from + (to - from) * 0.08);
    this.camera = near(this.camera, target, 0.5);
    this.zoom = near(this.zoom, zoom, 0.002);
    this.lift = near(this.lift, whole ? 0 : lift, 0.5);
    const w = this.span * this.zoom;
    this.set(this.svg, 'viewBox', `${(this.camera - w / 2).toFixed(1)} ${this.lift.toFixed(1)} ${w.toFixed(1)} ${(900 * this.zoom).toFixed(1)}`);
    return this.camera !== target || this.zoom !== zoom;
  }

  /** Draws the moment `t`. Returns true while something is still settling. */
  draw(t: number, scores: readonly number[], snap = false): boolean {
    const { tl, run } = this;
    const n = run.contenders.length;
    const onPodium = t >= tl.podium;
    let moving = false;
    let focus = 200;
    const racing = active(tl.races, t).length > 0;
    const size = laneScale(n);
    const best = Math.max(...scores);
    this.runners.forEach((el, i) => {
      const s = sample(tl.moves[i]!, t, { x: X.rest, y: laneY(i, n) });
      const standing = onPodium && run.contenders[i]!.qualified;
      const want = standing ? 60 + (scores[i] ?? 0) * 2.6 : 0;
      const h = this.heights[i]!;
      const next = snap || Math.abs(want - h) < 0.4 ? want : h + (want - h) * 0.12;
      moving ||= next !== want;
      this.heights[i] = next;
      const y = standing ? s.y + (GROUND - next - 742) * Math.min(1, s.p * 1.2) : s.y;
      const k = standing ? size + (0.95 - size) * s.p : size;
      this.set(el, 'transform', `translate(${s.x.toFixed(1)} ${(y - s.hop).toFixed(1)}) scale(${(s.dir * k).toFixed(3)} ${k.toFixed(3)})`);
      this.set(el, 'data-back', String(s.dir < 0));
      const cheer = t >= tl.verdict && standing && (run.verdict.pick === run.contenders[i]!.id || (run.verdict.kind === 'TOO_CLOSE_TO_CALL' && best - scores[i]! < 1));
      this.set(el, 'data-pose', (cheer ? 'cheer' : s.pose) satisfies Pose);
      if (s.p > 0 && s.p < 1) focus = s.x;
      const step = this.svg.querySelector(`[data-step="${i}"]`);
      if (step) {
        this.set(step, 'transform', `translate(${podiumX(run.contenders.slice(0, i).filter((c) => c.qualified).length, run.contenders.filter((c) => c.qualified).length)} ${(onPodium ? GROUND - next : 960).toFixed(1)})`);
        const text = step.querySelector('.score')!;
        const label = String(Math.round(scores[i] ?? 0));
        if (text.textContent !== label) text.textContent = label;
      }
    });

    const b = sample(tl.beaver, t, { x: X.builder, y: laneY(0, n) });
    const builder = this.pick('.builder');
    this.set(builder, 'transform', `translate(${b.x} ${(b.y - b.hop).toFixed(1)}) scale(${size})`);
    const work = active(tl.hammer, t)[0];
    this.set(builder, 'data-on', String(Boolean(work)));
    if (work) focus = 200;
    if (racing) focus = this.runners.reduce((sum, _, i) => sum + sample(tl.moves[i]!, t, { x: X.rest, y: 0 }).x, 0) / n;

    this.set(this.pick('.referee'), 'data-on', String(t > tl.stamp - 0.5 && t < tl.stamp + 0.5));
    this.set(this.pick('.book'), 'data-on', String(t >= tl.stamp));
    this.set(this.pick('[data-who=gate]'), 'data-on', String(active(tl.gating, t).length > 0));
    this.course(t);
    this.race(t);

    this.set(this.svg, 'data-phase', onPodium ? 'podium' : t >= tl.cleared ? 'race' : 'course');
    this.set(this.svg, 'data-verdict', String(t >= tl.verdict));
    const panning = onPodium
      ? this.frame(PODIUM, podiumGap(n) * n + 40, 190, snap)
      : this.frame(focus, racing ? 1000 : 0, racing ? -110 : 0, snap);
    return moving || panning;
  }

  private course(t: number): void {
    const { tl, run } = this;
    run.contenders.forEach((_, i) => {
      const jobs = tl.hammer.filter((h) => h.lane === i && t >= h.t0);
      const job = jobs.at(-1);
      const laid = job ? bricksLaid(job, t) : 0;
      this.set(this.pick(`[data-bricks="${i}"]`), 'data-n', String(laid));
      const open = active(tl.open, t).some((o) => o.lane === i);
      this.set(this.pick(`[data-barrier="${i}"]`), 'data-on', String(open));
      this.set(this.pick(`[data-lamp="${i}"]`), 'fill', open ? '#7dff9b' : '#ff5b3c');
      for (let h = 0; h < 3; h++) this.set(this.pick(`[data-hurdle="${i}-${h}"]`), 'data-on', String(active(tl.knocked, t).some((k) => k.lane === i && k.at === h)));
    });
  }

  private get headline(): string {
    const { kind, pick } = this.run.verdict;
    const name = this.run.contenders.find((c) => c.id === pick)?.name;
    return kind === 'WINNER' && name ? `${name} wins!` : words(kind.toLowerCase());
  }

  private race(t: number): void {
    const race = active(this.tl.races, t)[0];
    const over = t >= this.tl.verdict;
    const timing = active(this.tl.timing, t)[0];
    this.set(this.pick('.board'), 'data-on', String(Boolean(race ?? timing) || over));
    this.set(this.pick('.judge'), 'data-on', String(Boolean(timing ?? (race && t >= race.go))));
    if (race || timing || over) {
      const text = this.pick('.board text');
      const label = !race ? (timing ? words(timing.name) : this.headline) : t < race.go ? words(race.name) : t < race.go + 0.6 ? 'Go!' : words(race.name);
      if (text.textContent !== label) {
        text.textContent = label;
        text.style.fontSize = `${Math.min(38, 620 / label.length)}px`;
      }
    }
    this.runners.forEach((el, i) => {
      const lap = race?.laps[i];
      const done = race !== undefined && lap !== undefined && t >= race.finish[i]!;
      const tag = el.querySelector('.time')!;
      this.set(tag, 'data-on', String(done));
      const text = tag.querySelector('text')!;
      if (done && text.textContent !== ms(lap)) text.textContent = ms(lap);
    });
  }
}
