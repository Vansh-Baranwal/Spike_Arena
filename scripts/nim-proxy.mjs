// Local OpenAI-compatible proxy: Tirion -> NVIDIA NIM.
// Fixes model quirks in tool-call arguments (e.g. "pages":"None") and logs upstream errors.
// Run it next to Tirion when Tirion's build model is served by NVIDIA NIM (see README). The API key comes from
// Tirion's request header and is never logged.
import http from 'node:http';
import { appendFileSync } from 'node:fs';

const UPSTREAM = 'https://integrate.api.nvidia.com/v1';
const PORT = Number(process.env.NIM_PROXY_PORT ?? 8787);
const LOG = process.env.NIM_PROXY_LOG ?? 'nim-proxy.log';
const UPSTREAM_TIMEOUT_MS = 180_000; // a stuck upstream call fails fast so the client retries
const log = (m) => appendFileSync(LOG, `${new Date().toISOString()} ${m}\n`);

// Empty strings are kept: they can be real values (e.g. an empty file's content).
const JUNK = new Set(['None', 'null', 'undefined']);
// Keys where an empty string is a legitimate value and must be kept.
const KEEP_EMPTY = new Set(['content', 'contents', 'replace', 'search', 'old_string', 'new_string', 'text', 'input', 'stdin']);
function clean(value, key) {
  if (Array.isArray(value)) return value.length === 0 ? undefined : value.map((v) => clean(v));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      const c = clean(v, k);
      if (c !== undefined && c !== null) out[k] = c;
    }
    return out;
  }
  if (typeof value === 'string' && JUNK.has(value)) return undefined;
  if (value === '' && !KEEP_EMPTY.has(key)) return undefined;
  return value;
}
// Tool-specific fixes for arguments the model fills in redundantly.
function fixForTool(name, args) {
  if (name === 'read_slice' && args && typeof args.path === 'string') {
    if (Array.isArray(args.requests)) delete args.requests;
    if ('pages' in args && !/\.pdf$/i.test(args.path)) delete args.pages;
  }
  return args;
}
function fixArgs(raw, name) {
  try { return JSON.stringify(fixForTool(name, clean(JSON.parse(raw)) ?? {})); } catch { return raw; }
}

// Upstream call with an IDLE timeout (no bytes for IDLE_MS) and a total cap, retried on stalls,
// network errors and 5xx/429. Returns { status, ok, text, contentType } with the body fully read.
const IDLE_MS = 120_000;
const TOTAL_MS = 900_000;
async function readWithIdleTimeout(r, controller) {
  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let timer;
  const arm = () => { clearTimeout(timer); timer = setTimeout(() => controller.abort(new Error('upstream idle timeout')), IDLE_MS); };
  arm();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value, { stream: true });
      arm();
    }
  } finally { clearTimeout(timer); }
  return text + decoder.decode();
}
async function upstreamFetch(url, init, attempts = 3) {
  for (let i = 1; ; i++) {
    const controller = new AbortController();
    const total = setTimeout(() => controller.abort(new Error('upstream total timeout')), TOTAL_MS);
    try {
      const r = await fetch(url, { ...init, signal: controller.signal });
      const text = await readWithIdleTimeout(r, controller);
      if ((r.status >= 500 || r.status === 429) && i < attempts) { log(`RETRY ${i} status=${r.status}`); await new Promise((d) => setTimeout(d, 5000 * i)); continue; }
      return { status: r.status, ok: r.ok, text, contentType: r.headers.get('content-type') ?? 'application/json' };
    } catch (e) {
      if (i >= attempts) throw e;
      log(`RETRY ${i} ${e?.message ?? e}`);
      await new Promise((d) => setTimeout(d, 5000 * i));
    } finally { clearTimeout(total); }
  }
}
function sse(res, obj) { res.write(`data: ${JSON.stringify(obj)}\n\n`); }

async function handleChat(req, res, body) {
  const wantStream = body.stream === true;
  const upstreamBody = { ...body, stream: false };
  delete upstreamBody.stream_options;
  const r = await upstreamFetch(`${UPSTREAM}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: req.headers.authorization ?? '' },
    body: JSON.stringify(upstreamBody),
  });
  const text = r.text;
  if (!r.ok) {
    log(`UPSTREAM ${r.status} model=${body.model} keys=${Object.keys(body).join(',')} body=${text.slice(0, 800)}`);
    res.writeHead(r.status, { 'content-type': 'application/json' });
    return res.end(text);
  }
  const data = JSON.parse(text);
  for (const ch of data.choices ?? []) {
    for (const tc of ch.message?.tool_calls ?? []) {
      const before = tc.function.arguments;
      tc.function.arguments = fixArgs(before, tc.function.name);
      log(`TOOL ${tc.function.name} before=${before.slice(0, 200)} after=${tc.function.arguments.slice(0, 200)}`);
    }
  }
  if (!wantStream) {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(data));
  }
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const base = { id: data.id, object: 'chat.completion.chunk', created: data.created, model: data.model };
  for (const ch of data.choices ?? []) {
    const m = ch.message ?? {};
    const delta = { role: 'assistant' };
    if (m.reasoning_content) delta.reasoning_content = m.reasoning_content;
    if (m.content) delta.content = m.content;
    if (m.tool_calls) delta.tool_calls = m.tool_calls.map((t, i) => ({ index: i, id: t.id, type: 'function', function: t.function }));
    sse(res, { ...base, choices: [{ index: ch.index ?? 0, delta, finish_reason: null }] });
    sse(res, { ...base, choices: [{ index: ch.index ?? 0, delta: {}, finish_reason: ch.finish_reason }] });
  }
  if (data.usage) sse(res, { ...base, choices: [], usage: data.usage });
  res.write('data: [DONE]\n\n');
  res.end();
}

// Responses API: buffer the upstream SSE stream, replace each function call's argument deltas
// with one delta holding the cleaned arguments, and clean arguments in the done/completed events.
function fixItem(item) {
  if (item && item.type === 'function_call' && typeof item.arguments === 'string') {
    const before = item.arguments;
    item.arguments = fixArgs(before, item.name);
    if (before !== item.arguments) log(`FIX ${item.name} before=${before.slice(0, 200)} after=${item.arguments.slice(0, 200)}`);
  }
  return item;
}
function rewriteResponsesSse(text) {
  const out = [];
  const names = new Map();
  for (const block of text.split(/\n\n/)) {
    if (!block.trim()) continue;
    const dataLine = block.split('\n').find((l) => l.startsWith('data:'));
    if (!dataLine) { out.push(block); continue; }
    const payload = dataLine.slice(5).trim();
    let ev;
    try { ev = JSON.parse(payload); } catch { out.push(block); continue; }
    if (ev.item?.type === 'function_call' && ev.item.id) names.set(ev.item.id, ev.item.name);
    if (ev.type === 'response.function_call_arguments.delta') continue;
    if (ev.type === 'response.function_call_arguments.done') {
      ev.arguments = fixArgs(ev.arguments, ev.name ?? names.get(ev.item_id));
      const delta = { ...ev, type: 'response.function_call_arguments.delta', delta: ev.arguments };
      delete delta.arguments;
      out.push(`event: ${delta.type}\ndata: ${JSON.stringify(delta)}`);
    }
    if (ev.item) fixItem(ev.item);
    if (ev.response?.output) ev.response.output.forEach(fixItem);
    out.push(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}`);
  }
  return out.join('\n\n') + '\n\n';
}
async function handleResponses(req, res, raw) {
  const body = JSON.parse(raw);
  const r = await upstreamFetch(`${UPSTREAM}/responses`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: req.headers.authorization ?? '' },
    body: raw,
  });
  const text = r.text;
  if (!r.ok) {
    log(`UPSTREAM ${r.status} /responses model=${body.model} body=${text.slice(0, 800)}`);
    res.writeHead(r.status, { 'content-type': 'application/json' });
    return res.end(text);
  }
  if (body.stream) {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    return res.end(rewriteResponsesSse(text));
  }
  const data = JSON.parse(text);
  (data.output ?? []).forEach(fixItem);
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(data));
}

http.createServer(async (req, res) => {
  try {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString('utf8');
    const path = req.url.replace(/^\/v1/, '');
    log(`REQ ${req.method} ${req.url} bytes=${raw.length}`);
    if (req.method === 'POST' && path.startsWith('/chat/completions')) return await handleChat(req, res, JSON.parse(raw));
    if (req.method === 'POST' && path.startsWith('/responses')) return await handleResponses(req, res, raw);
    const r = await fetch(`${UPSTREAM}${path}`, {
      method: req.method,
      headers: { 'content-type': 'application/json', authorization: req.headers.authorization ?? '' },
      body: req.method === 'GET' ? undefined : raw,
    });
    res.writeHead(r.status, { 'content-type': r.headers.get('content-type') ?? 'application/json' });
    res.end(await r.text());
  } catch (e) {
    log(`PROXY_ERROR ${e?.message}`);
    res.writeHead(e?.name === 'TimeoutError' ? 504 : 502); res.end(JSON.stringify({ error: { message: String(e?.message) } }));
  }
}).listen(PORT, '127.0.0.1', () => log(`listening ${PORT}`));
