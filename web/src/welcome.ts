import * as api from './api.js';
import { coat } from './card.js';
import { face, fox, heron, runner } from './cast.js';
import { escape } from './metrics.js';
import { backdrop } from './scene.js';

const STEPS = ['person', 'key', 'star'] as const;
type Step = (typeof STEPS)[number];

const spot = (cls: string, x: number, y: number, scale: number, art: string): string => `<g class="${cls}" transform="translate(${x} ${y}) scale(${scale})">${art}</g>`;
const scenery = `<svg class="meadow" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice" aria-hidden="true">${backdrop(0)}
  ${spot('referee', 1390, 690, 1.25, heron)}${spot('scout', 190, 770, 2, fox)}${spot('', 1180, 800, 1, runner(1, 2))}${spot('', 420, 800, 1, runner(2, 3))}</svg>`;

const G = `<svg viewBox="0 0 48 48" width="22" height="22" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.5 0 6.7 1.2 9.2 3.6l6.9-6.9C35.9 2.4 30.5 0 24 0 14.6 0 6.5 5.4 2.6 13.2l8 6.2C12.4 13.7 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M47 24.6c0-1.6-.2-3.1-.4-4.6H24v9h12.9c-.6 3-2.3 5.5-4.8 7.2l7.7 6C44.4 38 47 31.8 47 24.6z"/><path fill="#FBBC05" d="M10.5 28.6a14.500 14.500 0 0 1 0-9.200l-8-6.200a24 24 0 0 0 0 21.600z"/><path fill="#34A853" d="M24 48c6.500 0 11.900-2.100 15.900-5.800l-7.700-6c-2.200 1.500-4.900 2.300-8.200 2.300-6.300 0-11.600-4.200-13.500-9.900l-8 6.200C6.500 42.600 14.600 48 24 48z"/></svg>`;
const STAR = 'M50 4l14 30 33 4-24 23 6 33-29-16-29 16 6-33L3 38l33-4z';
const out = (href: string, text: string): string => `<a class="out" href="${escape(href)}" target="_blank" rel="noreferrer">${escape(text)}</a>`;

/** Getting a start number: who you are, the key the agents run on, and a star if you like it. */
export class Welcome {
  private account!: api.Account;
  private step: Step = 'person';
  private provider = 'google';
  private changing = false;
  private finish: () => void = () => undefined;

  constructor(private readonly root: HTMLElement) {}

  /** Resolves when the person walks into the arena. */
  run(account: api.Account, problem = '', settings = false): Promise<void> {
    this.account = account;
    this.changing = settings;
    this.step = settings || account.person || !account.canSignIn ? 'key' : 'person';
    this.root.hidden = false;
    this.root.onclick = (e) => void this.click(e.target as HTMLElement);
    this.root.onsubmit = (e) => {
      e.preventDefault();
      void this.submit(e.target as HTMLFormElement);
    };
    this.draw(problem);
    return new Promise((resolve) => {
      this.finish = () => {
        this.root.hidden = true;
        this.root.innerHTML = '';
        resolve();
      };
    });
  }

  private draw(problem = ''): void {
    const { person, model } = this.account;
    const first = person?.name.split(' ')[0] ?? '';
    const at = STEPS.indexOf(this.step);
    // Google serves the photo; without a referrer it learns nothing about this page
    const photo = person && /^https:\/\/[\w.-]+\.googleusercontent\.com\//.test(person.picture) ? `<img src="${escape(person.picture)}" alt="" referrerpolicy="no-referrer">` : face(0);
    this.root.innerHTML = `${scenery}
      <div class="signup">
        <div class="bib-card" style="--c:${coat(0)}" data-step="${at}">
          <i></i><i></i><i></i><i></i>
          <div class="photo">${photo}</div>
          <strong>${escape(first || 'You')}</strong>
          <svg class="keymark" data-on="${model !== undefined}" viewBox="0 0 60 30" aria-hidden="true"><path d="M20 15H54V24M44 15v7" fill="none" stroke="#23202b" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="13" cy="15" r="9" fill="#ffc22e" stroke="#23202b" stroke-width="5"/></svg>
          <svg class="starmark" data-on="${this.step === 'star'}" viewBox="0 0 100 100" aria-hidden="true"><path d="${STAR}" fill="#ffc22e" stroke="#23202b" stroke-width="7" stroke-linejoin="round"/></svg>
        </div>
        <div class="paper step">${this[this.step]()}<p class="error" role="alert">${escape(problem)}</p></div>
      </div>`;
    this.root.querySelector<HTMLElement>('.step input:not([type=radio]), .step .big, .step .google')?.focus();
  }

  private person(): string {
    return `<h1>Spike Arena</h1><p>Every option gets built. The best one wins.</p><button type="button" class="google" data-login>${G}Sign in with Google</button>`;
  }

  private key(): string {
    const { providers, model, sonar, person, canSignIn, sonarKeyPage } = this.account;
    const p = providers.find((x) => x.id === this.provider) ?? providers[0]!;
    return `<h1>${this.changing ? 'Keys' : 'Your model key'}</h1>
      <form data-form="model">
        <fieldset class="makers" aria-label="Model provider">${providers.map((x) => `<label><input type="radio" name="provider" value="${x.id}" ${x.id === p.id ? 'checked' : ''}>${escape(x.name)}${x.free ? '<small>free tier</small>' : ''}</label>`).join('')}</fieldset>
        <ol><li>${out(p.keyPage, `Create a ${p.name} key`)}</li><li><input name="key" type="password" placeholder="Paste it here" aria-label="${escape(p.name)} key" autocomplete="off" spellcheck="false" required></li></ol>
        <details><summary>${escape(p.model)}</summary><input name="model" value="${escape(p.model)}" aria-label="Model" spellcheck="false" autocomplete="off"></details>
        <button class="big">Check the key</button>${model ? `<button type="button" class="plain" data-next>Keep ${escape(model.provider)}</button>` : ''}
      </form>
      <details class="extra" ${this.changing ? 'open' : ''}><summary>SonarQube Cloud ${sonar ? '<b>connected</b>' : '<small>only for contests on GitHub</small>'}</summary>
        <form data-form="sonar">${out(sonarKeyPage, 'Create a token')}<input name="token" type="password" placeholder="Token" aria-label="SonarQube token" autocomplete="off" required><input name="organization" placeholder="Organization key" aria-label="SonarQube organization key" autocomplete="off" spellcheck="false" required><button class="plain">Connect</button></form>
      </details>
      ${this.changing ? `<footer>${person ? `<span>${escape(person.email)}</span><button type="button" class="plain" data-logout>Sign out</button>` : canSignIn ? '<button type="button" class="plain" data-login>Sign in with Google</button>' : ''}<button type="button" class="big" data-close>Done</button></footer>` : ''}`;
  }

  private star(): string {
    return `<h1>Ready to race</h1><p>Like the arena? A star helps others find it.</p>
      <a class="big starry" href="${escape(this.account.repo)}" target="_blank" rel="noreferrer" data-starred><svg viewBox="0 0 100 100" width="26" height="26" aria-hidden="true"><path d="${STAR}" fill="#ffc22e" stroke="#23202b" stroke-width="8" stroke-linejoin="round"/></svg>Star on GitHub</a>
      <button type="button" class="big enter" data-enter>Enter the arena</button>`;
  }

  private complain(err: unknown): void {
    this.root.querySelector('.step > .error')!.textContent = err instanceof Error ? err.message : String(err);
  }

  private async click(el: HTMLElement): Promise<void> {
    if (el instanceof HTMLInputElement && el.name === 'provider') {
      this.provider = el.value;
      return this.draw();
    }
    const d = el.closest<HTMLElement>('button, a')?.dataset;
    if (!d) return;
    try {
      if ('login' in d) location.href = (await api.login()).url;
      if ('logout' in d) {
        await api.logout();
        location.reload();
      }
      if ('next' in d) this.changing ? this.finish() : this.go('star');
      if ('starred' in d) this.root.querySelector('.starmark')!.classList.add('spin');
      if ('close' in d) this.finish();
      if ('enter' in d) {
        await api.welcomed();
        this.finish();
      }
    } catch (err) {
      this.complain(err);
    }
  }

  private go(step: Step): void {
    this.step = step;
    this.draw();
  }

  private async submit(form: HTMLFormElement): Promise<void> {
    const value = (name: string): string => (form.elements.namedItem(name) as HTMLInputElement).value;
    const button = form.querySelector<HTMLButtonElement>('button:not([type])')!;
    this.complain('');
    button.disabled = true;
    this.root.toggleAttribute('data-busy', true);
    try {
      if (form.dataset.form === 'sonar') {
        this.account = await api.setSonar(value('token'), value('organization'));
        this.draw();
      } else {
        this.account = await api.setModel(this.provider, value('key'), value('model'));
        if (this.changing) this.draw();
        else this.go('star');
      }
    } catch (err) {
      this.complain(err);
    } finally {
      button.disabled = false;
      this.root.toggleAttribute('data-busy', false);
    }
  }
}
