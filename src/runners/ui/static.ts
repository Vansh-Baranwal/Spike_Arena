import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': TYPES['.json'], 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(body));
}

/** Serves one file of the built screen; never anything outside `dir`. */
export async function sendFile(res: ServerResponse, dir: string, urlPath: string): Promise<void> {
  const file = normalize(join(dir, urlPath === '/' ? 'index.html' : urlPath));
  const body = file.startsWith(normalize(dir) + sep) ? await readFile(file).catch(() => undefined) : undefined;
  if (!body) return sendJson(res, 404, { error: 'Not found' });
  const hashed = urlPath.startsWith('/assets/');
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': hashed ? 'max-age=31536000, immutable' : 'no-cache', 'x-content-type-options': 'nosniff' });
  res.end(body);
}

const MAX_BODY = 200_000;

export async function readBody(req: IncomingMessage): Promise<unknown> {
  let text = '';
  for await (const chunk of req.setEncoding('utf8')) {
    text += chunk as string;
    if (text.length > MAX_BODY) throw new Error('That is too long.');
  }
  return JSON.parse(text || '{}') as unknown;
}

/**
 * The server can start builds, so only its own page may talk to it: the Host check stops other sites that
 * point their name at this computer, and the Origin and content-type checks stop forms on other sites.
 */
export function isOwnPage(req: Pick<IncomingMessage, 'method' | 'headers'>, port: number): boolean {
  const hosts = [`localhost:${port}`, `127.0.0.1:${port}`];
  if (!hosts.includes(req.headers.host ?? '')) return false;
  const origin = req.headers.origin;
  if (origin !== undefined && !hosts.some((h) => origin === `http://${h}`)) return false;
  return req.method === 'GET' || (req.headers['content-type'] ?? '').startsWith('application/json');
}
