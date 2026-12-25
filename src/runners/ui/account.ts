import { mkdir, writeFile, chmod, rename } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import type { ModelRoute } from '../../adapters/coding-agent/tirion.js';
import type { ExecFn, FetchFn } from '../../adapters/process.js';
import type { ArenaConfig } from '../arena.js';
import { GoogleSignIn, type Person, type PostForm } from './google.js';

/** Model providers a key can be entered for. `profile` is Tirion's name for them. */
export const PROVIDERS = {
  google: { name: 'Gemini', keyPage: 'https://aistudio.google.com/app/apikey', model: 'gemini-3.1-flash-lite', free: true, test: 'https://generativelanguage.googleapis.com/v1beta/models' },
  anthropic: { name: 'Claude', keyPage: 'https://platform.claude.com/settings/keys', model: 'claude-sonnet-5-5', free: false, test: 'https://api.anthropic.com/v1/models' },
  openai: { name: 'OpenAI', keyPage: 'https://platform.openai.com/api-keys', model: 'gpt-6.1-terra', free: false, test: 'https://api.openai.com/v1/models' },
  openrouter: { name: 'OpenRouter', keyPage: 'https://openrouter.ai/settings/keys', model: 'anthropic/claude-sonnet-5.5', free: false, test: 'https://openrouter.ai/api/v1/key' },
} as const;
type Provider = keyof typeof PROVIDERS;

export const SONAR_KEY_PAGE = 'https://sonarcloud.io/account/security';
export const REPO = 'https://github.com/Vansh-Baranwal/Spike_Arena';

interface Settings {
  person?: Person;
  route?: ModelRoute;
  sonar?: { token: string; organization: string };
  /** The welcome was walked through to the end. */
  welcomed?: boolean;
}

/** What the page may know. Keys never go back to it. */
export interface Account {
  person?: Person;
  /** False when this copy of the app has no Google client, so there is nothing to sign in with. */
  canSignIn: boolean;
  model?: { provider: string; model: string };
  sonar: boolean;
  welcomed: boolean;
  providers: { id: string; name: string; keyPage: string; model: string; free: boolean }[];
  sonarKeyPage: string;
  repo: string;
}

export interface AccountDeps {
  exec: ExecFn;
  fetch: FetchFn;
  env: NodeJS.ProcessEnv;
  postForm?: PostForm;
}

const headersFor = (provider: Provider, key: string): Record<string, string> => {
  if (provider === 'google') return { 'x-goog-api-key': key };
  if (provider === 'anthropic') return { 'x-api-key': key, 'anthropic-version': '2023-06-01' };
  return { Authorization: `Bearer ${key}` };
};

const isProvider = (id: string): id is Provider => Object.hasOwn(PROVIDERS, id);
const MODEL = /^[\w.:/@-]{1,100}$/;

/** Who uses this copy of the arena, and with which keys. Kept in .arena/settings.json on this computer. */
export class AccountBook {
  private readonly file: string;
  private settings: Settings;
  private readonly signIn: GoogleSignIn | undefined;
  /** Models from .env, used after the one chosen here. */
  private readonly fallbacks: ModelRoute[];

  constructor(
    private readonly cfg: ArenaConfig,
    private readonly deps: AccountDeps,
  ) {
    this.file = resolve(cfg.stateRoot, '..', 'settings.json');
    this.settings = this.load();
    this.fallbacks = [...cfg.routes];
    const { GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_SECRET: secret } = deps.env;
    this.signIn = id ? new GoogleSignIn({ id, secret: secret ?? '' }, deps.postForm) : undefined;
    this.use();
  }

  private load(): Settings {
    try {
      return JSON.parse(readFileSync(this.file, 'utf8')) as Settings;
    } catch {
      return {};
    }
  }

  private async save(change: Settings): Promise<void> {
    this.settings = { ...this.settings, ...change };
    await mkdir(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    await writeFile(tmp, JSON.stringify(this.settings, null, 2), { encoding: 'utf8', mode: 0o600 });
    await chmod(tmp, 0o600);
    await rename(tmp, this.file);
    this.use();
  }

  /** Runs are processes of their own: they get the settings through their environment. */
  private use(): void {
    const { route, sonar } = this.settings;
    const { cfg, deps } = this;
    if (route) {
      const same = (r: ModelRoute): boolean => r.profile === route.profile && r.model === route.model;
      cfg.routes.splice(0, cfg.routes.length, route, ...this.fallbacks.filter((r) => !same(r)));
      deps.env.TIRION_ROUTES = cfg.routes.map((r) => `${r.profile}:${r.model}`).join(',');
    }
    if (sonar) {
      Object.assign(cfg.sonar, sonar);
      deps.env.SONAR_TOKEN = sonar.token;
      deps.env.SONAR_ORGANIZATION = sonar.organization;
    }
  }

  view(): Account {
    const { person, welcomed } = this.settings;
    const [route] = this.cfg.routes;
    return {
      ...(person ? { person } : {}),
      canSignIn: this.signIn !== undefined,
      ...(route ? { model: { provider: isProvider(route.profile) ? PROVIDERS[route.profile].name : route.profile, model: route.model } } : {}),
      sonar: this.cfg.sonar.token !== '',
      welcomed: welcomed === true,
      providers: Object.entries(PROVIDERS).map(([id, { name, keyPage, model, free }]) => ({ id, name, keyPage, model, free })),
      sonarKeyPage: SONAR_KEY_PAGE,
      repo: REPO,
    };
  }

  beginSignIn(port: number): string {
    if (!this.signIn) throw new Error('This copy of the arena has no Google sign-in yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to .env.');
    return this.signIn.begin(port);
  }

  async finishSignIn(query: URLSearchParams): Promise<void> {
    if (!this.signIn) throw new Error('Google sign-in is not set up.');
    await this.save({ person: await this.signIn.finish(query) });
  }

  async signOut(): Promise<void> {
    delete this.settings.person;
    await this.save({ welcomed: false });
  }

  /** Asks the provider whether the key is good, which costs nothing, then hands it to Tirion's own key store. */
  async setModel(provider: string, key: string, model: string): Promise<void> {
    if (!isProvider(provider)) throw new Error('Choose a model provider.');
    const { name, test, model: usual } = PROVIDERS[provider];
    const trimmed = key.trim();
    if (!/^[\x21-\x7e]{12,500}$/.test(trimmed)) throw new Error(`That does not look like a ${name} key.`);
    const wanted = model.trim() || usual;
    if (!MODEL.test(wanted)) throw new Error('That is not a model name.');
    const res = await this.deps.fetch(test, { headers: headersFor(provider, trimmed) }).catch(() => undefined);
    if (!res) throw new Error(`${name} could not be reached. Check your internet connection.`);
    if ([400, 401, 403].includes(res.status)) throw new Error(`${name} did not accept this key.`);
    if (!res.ok) throw new Error(`${name} answered with an error (${res.status}). Try again in a moment.`);
    const stored = await this.deps.exec(this.cfg.tirionBin, ['auth', 'set', provider], { cwd: this.cfg.root, timeoutMs: 30_000, input: trimmed });
    if (stored.code !== 0) throw new Error(stored.code === 127 ? 'Tirion is not installed. Install it first, then add the key.' : 'Tirion could not store the key.');
    await this.save({ route: { profile: provider, model: wanted } });
  }

  async setSonar(token: string, organization: string): Promise<void> {
    const sonar = { token: token.trim(), organization: organization.trim() };
    if (!/^[\x21-\x7e]{20,200}$/.test(sonar.token)) throw new Error('That does not look like a SonarQube token.');
    if (!/^[\w-]{1,255}$/.test(sonar.organization)) throw new Error('Give the key of your SonarQube organization.');
    const res = await this.deps.fetch('https://sonarcloud.io/api/authentication/validate', { headers: { Authorization: `Bearer ${sonar.token}` } }).catch(() => undefined);
    if (!res) throw new Error('SonarQube Cloud could not be reached.');
    const body = (await res.json().catch(() => ({}))) as { valid?: boolean };
    if (!res.ok || body.valid !== true) throw new Error('SonarQube did not accept this token.');
    await this.save({ sonar });
  }

  welcome(): Promise<void> {
    return this.save({ welcomed: true });
  }
}
