import { existsSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { TirionAgent } from '../../adapters/coding-agent/tirion.js';
import { GitWorktrees } from '../../adapters/git/worktrees.js';
import { realExec } from '../../adapters/process.js';
import { scrubbedEnv } from '../../engine/checks.js';
import { CourseBuilder, saveDecision } from '../../engine/scout/course.js';
import { pinPackages } from '../../engine/scout/plan.js';
import type { ArenaConfig } from '../arena.js';
import { ArenaSession, BusyError, courseIds, launchCli, type Outside, type Session } from './session.js';
import { isOwnPage, readBody, sendFile, sendJson } from './static.js';

/** The real agent, git and command line behind the screen. */
export function realOutside(cfg: ArenaConfig): Outside {
  const agent = new TirionAgent({ bin: cfg.tirionBin, exec: realExec, routes: cfg.routes, env: process.env });
  const git = new GitWorktrees(realExec);
  const sandboxEnv = scrubbedEnv(process.env);
  const repoUrl = cfg.targetRepoUrl ?? '';
  const repoDir = join(cfg.workdir, repoUrl.replace(/\.git$/, '').split('/').at(-1) ?? 'target');
  return {
    agent,
    buildCourse: (id, plan, onStep) => {
      if (!repoUrl) throw new Error('TARGET_REPO_URL is missing in .env.');
      return new CourseBuilder({ agent, git, exec: realExec, sandboxEnv, workdir: cfg.workdir, logDir: join(cfg.stateRoot, 'scout', id), repoUrl, repoDir, onStep }).build(id, plan);
    },
    taken: () => courseIds(cfg.workdir),
    pin: (plan) => pinPackages(plan, realExec, cfg.root, sandboxEnv),
    save: (id, yaml) => saveDecision(cfg.root, id, yaml),
    launch: (file, quick) => launchCli(cfg.root, file, quick),
  };
}

type Handler = (session: ArenaSession, url: URL, body: Record<string, unknown>) => Promise<unknown>;

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

const ROUTES: Record<string, Handler> = {
  'GET /api/home': async (s) => ({ decisions: await s.decisions(), runs: await s.runs() }),
  'GET /api/replay': async (s, url) => {
    const run = await s.replay(url.searchParams.get('run') ?? '', url.searchParams.get('decision') ?? '');
    if (!run) throw new Error('That run was not found.');
    return run;
  },
  'POST /api/scout': (s, _url, body) => s.scout(text(body.text)),
  'POST /api/start': async (s, _url, body) => {
    const quick = body.quick === true;
    if (body.plan) s.startPlan(body.plan, quick);
    else await s.startDecision(text(body.decision), quick);
    return { ok: true };
  },
  'POST /api/stop': async (s) => {
    s.stop();
    return { ok: true };
  },
};

function stream(req: IncomingMessage, res: ServerResponse, session: ArenaSession): void {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
  const send = (s: Session): void => void res.write(`data: ${JSON.stringify(s)}\n\n`);
  send(session.state);
  const off = session.onChange(send);
  req.on('close', off);
}

async function handle(req: IncomingMessage, res: ServerResponse, session: ArenaSession, port: number, dist: string): Promise<void> {
  if (!isOwnPage(req, port)) return sendJson(res, 403, { error: 'Only the arena page may do this.' });
  const url = new URL(req.url ?? '/', `http://localhost:${port}`);
  if (url.pathname === '/api/live') return stream(req, res, session);
  if (!url.pathname.startsWith('/api/')) return sendFile(res, dist, decodeURIComponent(url.pathname));
  const route = ROUTES[`${req.method} ${url.pathname}`];
  if (!route) return sendJson(res, 404, { error: 'Not found' });
  try {
    const body = req.method === 'POST' ? ((await readBody(req)) as Record<string, unknown>) : {};
    sendJson(res, 200, await route(session, url, body));
  } catch (err) {
    sendJson(res, err instanceof BusyError ? 409 : 400, { error: (err as Error).message.slice(0, 500) });
  }
}

/** `arena ui`: the screen on this computer only. */
export async function serveUi(cfg: ArenaConfig, port: number, outside: Outside = realOutside(cfg), dist = join(cfg.root, 'web', 'dist')): Promise<{ server: Server; url: string; session: ArenaSession; close: () => void }> {
  if (!existsSync(join(dist, 'index.html'))) throw new Error('The screen is not built yet. Run: npm run ui');
  const session = new ArenaSession(cfg, outside);
  const server = createServer((req, res) => {
    const actual = (server.address() as AddressInfo).port;
    handle(req, res, session, actual, dist).catch(() => {
      if (!res.headersSent) sendJson(res, 500, { error: 'Something went wrong.' });
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  let reading = false;
  const timer = setInterval(() => {
    if (reading) return;
    reading = true;
    session.refresh().catch(() => undefined).finally(() => (reading = false));
  }, 1000);
  const close = (): void => {
    clearInterval(timer);
    server.closeAllConnections();
    server.close();
  };
  return { server, url: `http://localhost:${(server.address() as AddressInfo).port}`, session, close };
}
