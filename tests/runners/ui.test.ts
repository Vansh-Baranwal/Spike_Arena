import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { get, type IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FakeCodingAgent } from '../../src/adapters/coding-agent/fake.js';
import { configFromEnv } from '../../src/runners/arena.js';
import { serveUi } from '../../src/runners/ui/server.js';
import type { Outside } from '../../src/runners/ui/session.js';
import { isOwnPage } from '../../src/runners/ui/static.js';
import { saveDecision } from '../../src/engine/spiky/course.js';

const plan = {
  question: 'Which CSV parser?', job: 'Parses CSV.', rules: ['a', 'b'],
  options: [{ name: 'One', brief: 'x', package: '' }, { name: 'Two', brief: 'y', package: '' }],
  races: [{ name: 'Big', what: 'rows' }], cares: { speed: 50, size: 50, memory: 0, simplicity: 0, cleanliness: 0 },
};

let close = (): void => undefined;
afterEach(() => close());

async function app(over: Partial<Outside> = {}) {
  const root = await mkdtemp(join(tmpdir(), 'arena-ui-'));
  await mkdir(join(root, 'dist'), { recursive: true });
  await writeFile(join(root, 'dist/index.html'), '<h1>arena</h1>');
  await writeFile(join(root, 'secret.txt'), 'secret');
  await mkdir(join(root, 'decisions'), { recursive: true });
  process.env.TARGET_REPO_URL ??= 'https://github.com/x/y';
  const launched: string[] = [];
  const children: EventEmitter[] = [];
  const outside: Outside = {
    agent: new FakeCodingAgent(() => ({ finalText: JSON.stringify(plan) })),
    buildCourse: async (id, _plan, onStep) => {
      onStep('tests', 1);
      return { id, branch: `arena/course/${id}`, dir: '' };
    },
    look: async () => Promise.reject(new Error('no project')),
    taken: async () => [],
    pin: async () => ({}),
    save: (id, yaml) => saveDecision(root, id, yaml),
    launch: (file) => {
      launched.push(file);
      const child = new EventEmitter();
      children.push(child);
      return child as ChildProcess;
    },
    ...over,
  };
  const ui = await serveUi(configFromEnv(root, {}), 0, outside, join(root, 'dist'));
  close = ui.close;
  const post = async (path: string, body: unknown) => {
    const res = await fetch(`${ui.url}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  const stage = async (want: string) => {
    for (let i = 0; i < 100 && ui.session.state.stage !== want; i++) await new Promise((r) => setTimeout(r, 10));
    return ui.session.state;
  };
  return { ...ui, post, stage, launched, children };
}

describe('arena ui', () => {
  it('goes from a question to a running engine', async () => {
    const a = await app();
    expect(await a.post('/api/spiky', { text: 'csv?' })).toMatchObject({ status: 200, body: { question: plan.question } });
    expect((await a.post('/api/start', { plan, quick: true })).status).toBe(200);
    expect(await a.stage('running')).toMatchObject({ canStop: true });
    expect(a.launched[0]).toContain('csv-parser.spike.yaml');
    const home = (await (await fetch(`${a.url}/api/home`)).json()) as { decisions: { id: string }[] };
    expect(home.decisions.map((d) => d.id)).toEqual(['csv-parser']);
    expect((await a.post('/api/spiky', { text: 'another' })).status).toBe(409);
  });

  it('says why a run or a course failed and is ready again', async () => {
    const a = await app({ buildCourse: async () => Promise.reject(new Error('no fair tests')) });
    await a.post('/api/start', { plan });
    expect(await a.stage('idle')).toMatchObject({ error: 'no fair tests' });
    close();
    const b = await app();
    await b.post('/api/start', { plan });
    await b.stage('running');
    b.children[0]!.emit('close', 1);
    expect(b.session.state).toMatchObject({ stage: 'idle', error: expect.stringContaining('exit 1') as string });
  });

  it('refuses plans and decisions that do not exist or do not add up', async () => {
    const a = await app();
    expect((await a.post('/api/start', { plan: { ...plan, options: [] } })).status).toBe(400);
    expect((await a.post('/api/start', { decision: '../../x' })).body.error).toContain('no decision called');
    expect((await a.post('/api/stop', {})).status).toBe(400);
    expect((await fetch(`${a.url}/api/replay?run=..&decision=..`)).status).toBe(400);
  });

  it('serves only its own folder, only to its own page', async () => {
    const a = await app();
    expect(await (await fetch(a.url)).text()).toContain('arena');
    const status = await new Promise<number | undefined>((resolve) => {
      const port = Number(new URL(a.url).port);
      get({ host: '127.0.0.1', port, path: '/..%2fsecret.txt' , headers: { host: `localhost:${port}` } }, (r: IncomingMessage) => resolve(r.statusCode));
    });
    expect(status).toBe(404);
    const json = { 'content-type': 'application/json' };
    expect(isOwnPage({ method: 'GET', headers: { host: 'localhost:1' } }, 1)).toBe(true);
    expect(isOwnPage({ method: 'GET', headers: { host: 'evil.com' } }, 1)).toBe(false);
    expect(isOwnPage({ method: 'POST', headers: { host: 'localhost:1', origin: 'http://evil.com', ...json } }, 1)).toBe(false);
    expect(isOwnPage({ method: 'POST', headers: { host: 'localhost:1', 'content-type': 'text/plain' } }, 1)).toBe(false);
  });
});
