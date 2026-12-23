import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  incidentsFromLog,
  needsYou,
  renderAdr,
  renderMorningHtml,
  renderMorningMarkdown,
  wentWrong,
  headline,
  type Evidence,
  type MorningInput,
} from '../core/report/index.js';
import { readJson } from './store/atomic.js';

export interface ReportRequest {
  reportsDir: string;
  runId: string;
  logPath: string;
  startedAt: string;
  finishedAt: string;
  unfinished: string[];
  targetRepoUrl?: string;
  /** Optional Slack/Discord-compatible webhook. */
  webhookUrl?: string;
  post?: (url: string, body: string) => Promise<void>;
}

export async function loadEvidence(reportsDir: string, runId: string): Promise<Evidence[]> {
  const dir = join(reportsDir, runId);
  let names: string[] = [];
  try {
    // only decision folders; report.md / report.html / adr/ sit next to them
    names = (await readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory() && d.name !== 'adr').map((d) => d.name);
  } catch {
    return [];
  }
  const out: Evidence[] = [];
  for (const name of [...names].sort((a, b) => a.localeCompare(b))) {
    const e = await readJson<Evidence>(join(dir, name, 'evidence.json'));
    if (e) out.push(e);
  }
  return out;
}

/** The Historian's output: report.md, report.html and one ADR per decision. Returns the paths written. */
export async function writeReports(req: ReportRequest): Promise<{ md: string; html: string; adrs: string[] }> {
  const evidences = await loadEvidence(req.reportsDir, req.runId);
  const log = await readFile(req.logPath, 'utf8').catch(() => '');
  const input: MorningInput = {
    runId: req.runId,
    evidences,
    incidents: incidentsFromLog(log),
    logPath: req.logPath,
    startedAt: req.startedAt,
    finishedAt: req.finishedAt,
    unfinished: req.unfinished,
  };
  if (req.targetRepoUrl) input.targetRepoUrl = req.targetRepoUrl;
  const dir = join(req.reportsDir, req.runId);
  await mkdir(join(dir, 'adr'), { recursive: true });
  const md = join(dir, 'report.md');
  const html = join(dir, 'report.html');
  await writeFile(md, renderMorningMarkdown(input), 'utf8');
  await writeFile(html, renderMorningHtml(input, { wentWrong: wentWrong(input), needsYou: needsYou(input) }), 'utf8');
  const adrs: string[] = [];
  let n = 1;
  for (const e of evidences) {
    const p = join(dir, 'adr', `ADR-${e.decision.id}.md`);
    await writeFile(p, renderAdr(e, n++), 'utf8');
    adrs.push(p);
  }
  if (req.webhookUrl && req.post) {
    const text = [headline(input), ...needsYou(input)].join('\n');
    await req.post(req.webhookUrl, JSON.stringify({ text, content: text }));
  }
  return { md, html, adrs };
}
