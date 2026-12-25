import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FetchFn } from '../../src/adapters/process.js';
import { configFromEnv } from '../../src/runners/arena.js';
import { AccountBook } from '../../src/runners/ui/account.js';
import { listFolder } from '../../src/runners/ui/folders.js';
import { GoogleSignIn } from '../../src/runners/ui/google.js';
import { fakeExec } from '../fixtures/fakes.js';

const KEY = 'AIza-secret-key-1234567890';
const answers = (status: number, body: unknown = {}): FetchFn => async () => ({ ok: status < 400, status, json: async () => body });

async function book(env: NodeJS.ProcessEnv = {}, fetchFn: FetchFn = answers(200), code = 0) {
  const root = await mkdtemp(join(tmpdir(), 'arena-account-'));
  const exec = fakeExec(() => ({ code }));
  const cfg = configFromEnv(root, env);
  return { root, env, cfg, exec, book: new AccountBook(cfg, { exec, fetch: fetchFn, env }), again: () => new AccountBook(configFromEnv(root, {}), { exec, fetch: fetchFn, env: {} }) };
}

describe('model key', () => {
  it('goes to Tirion only, through stdin, and the model is used from then on', async () => {
    const a = await book({ TIRION_ROUTES: 'nvidia:nemo' });
    await a.book.setModel('google', ` ${KEY}\n`, '');
    expect(a.exec.calls[0]).toMatchObject({ cmd: 'tirion', args: ['auth', 'set', 'google'], opts: { input: KEY } });
    expect(a.exec.calls[0]?.args.join(' ')).not.toContain(KEY);
    expect(a.env.TIRION_ROUTES).toBe('google:gemini-3.1-flash-lite,nvidia:nemo');
    expect(await readFile(join(a.root, '.arena/settings.json'), 'utf8')).not.toContain(KEY);
    expect(JSON.stringify(a.book.view())).not.toContain(KEY);
    expect(a.again().view()).toMatchObject({ model: { provider: 'Gemini', model: 'gemini-3.1-flash-lite' }, welcomed: false });
  });

  it('is refused with the reason', async () => {
    await expect((await book()).book.setModel('nobody', KEY, '')).rejects.toThrow('Choose');
    await expect((await book()).book.setModel('google', 'short', '')).rejects.toThrow('does not look like');
    await expect((await book()).book.setModel('google', KEY, 'x y')).rejects.toThrow('model name');
    await expect((await book({}, answers(401))).book.setModel('anthropic', KEY, '')).rejects.toThrow('did not accept');
    await expect((await book({}, answers(503))).book.setModel('openai', KEY, '')).rejects.toThrow('503');
    await expect((await book({}, async () => Promise.reject(new Error('offline')))).book.setModel('openai', KEY, '')).rejects.toThrow('could not be reached');
    await expect((await book({}, answers(200), 127)).book.setModel('google', KEY, '')).rejects.toThrow('not installed');
    await expect((await book({}, answers(200), 1)).book.setModel('google', KEY, '')).rejects.toThrow('could not store');
  });
});

describe('SonarQube token', () => {
  const token = 'sqp_12345678901234567890';
  it('is checked before it is kept', async () => {
    const a = await book({}, answers(200, { valid: true }));
    await a.book.setSonar(token, 'my-org');
    expect(a.env).toMatchObject({ SONAR_TOKEN: token, SONAR_ORGANIZATION: 'my-org' });
    expect(a.book.view().sonar).toBe(true);
    await expect((await book({}, answers(200, { valid: false }))).book.setSonar(token, 'my-org')).rejects.toThrow('did not accept');
    await expect(a.book.setSonar('x', 'my-org')).rejects.toThrow('token');
    await expect(a.book.setSonar(token, 'my org')).rejects.toThrow('organization');
  });
});

describe('Google sign-in', () => {
  const claims = (over: object = {}) => ({ iss: 'https://accounts.google.com', aud: 'me', exp: 2000, name: 'Ann Lee', email: 'ann@example.com', picture: 'p', ...over });
  const signIn = (over: object = {}, now = { ms: 1_000_000 }) => {
    const sent: Record<string, string>[] = [];
    let nonce = '';
    const g = new GoogleSignIn({ id: 'me', secret: 's' }, async (_url, form) => {
      sent.push(form);
      return { ok: true, body: { id_token: `h.${Buffer.from(JSON.stringify({ nonce, ...claims(over) })).toString('base64url')}.s` } };
    }, () => now.ms);
    const url = new URL(g.begin(4173));
    nonce = url.searchParams.get('nonce')!;
    return { g, url, sent, state: url.searchParams.get('state')! };
  };
  const back = (q: Record<string, string>) => new URLSearchParams(q);

  it('returns who it is, once', async () => {
    const { g, url, sent, state } = signIn();
    expect(url.origin).toBe('https://accounts.google.com');
    expect(url.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:4173/auth/google');
    expect(await g.finish(back({ state, code: 'c' }))).toEqual({ name: 'Ann Lee', email: 'ann@example.com', picture: 'p' });
    expect(sent[0]?.code_verifier).toMatch(/^[\w-]{43}$/);
    await expect(g.finish(back({ state, code: 'c' }))).rejects.toThrow('expired');
  });

  it('refuses answers that belong to something else', async () => {
    await expect(signIn().g.finish(back({ state: 'other', code: 'c' }))).rejects.toThrow('expired');
    const cancelled = signIn();
    await expect(cancelled.g.finish(back({ state: cancelled.state, error: 'access_denied' }))).rejects.toThrow('cancelled');
    for (const over of [{ aud: 'someone' }, { iss: 'https://evil.com' }, { nonce: 'x' }, { exp: 1 }]) {
      const s = signIn(over);
      await expect(s.g.finish(back({ state: s.state, code: 'c' })), JSON.stringify(over)).rejects.toThrow('does not belong');
    }
    const now = { ms: 1_000_000 };
    const late = signIn({}, now);
    now.ms += 11 * 60_000;
    await expect(late.g.finish(back({ state: late.state, code: 'c' }))).rejects.toThrow('expired');
  });

  it('is only offered when the app has a Google client', async () => {
    const none = await book();
    expect(none.book.view().canSignIn).toBe(false);
    expect(() => none.book.beginSignIn(1)).toThrow('GOOGLE_CLIENT_ID');
    await expect(none.book.finishSignIn(back({}))).rejects.toThrow('not set up');
    expect((await book({ GOOGLE_CLIENT_ID: 'me' })).book.beginSignIn(1)).toContain('client_id=me');
    await none.book.welcome();
    expect(none.book.view().welcomed).toBe(true);
    await none.book.signOut();
    expect(none.again().view().welcomed).toBe(false);
  });
});

describe('folder list', () => {
  it('shows names of folders and code, nothing else', async () => {
    const root = await mkdtemp(join(tmpdir(), 'arena-folders-'));
    for (const d of ['src', 'node_modules', '.git']) await mkdir(join(root, d));
    for (const f of ['package.json', 'a.ts', 'a.test.ts', '.env']) await writeFile(join(root, f), '{}');
    expect(await listFolder(root, true)).toMatchObject({ path: root, project: true, folders: ['src'], files: ['a.ts'] });
    expect((await listFolder(root, false)).files).toEqual([]);
    expect((await listFolder('', false)).path).not.toBe('');
    await expect(listFolder(join(root, 'nope'), false)).rejects.toThrow('cannot be opened');
  });
});
