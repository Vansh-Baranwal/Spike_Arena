#!/usr/bin/env node
// Supervisor for the unattended run: starts `arena night`, and restarts it if it stops with an error,
// so a crash at 3 AM is recovered without a human. Every stop and restart is appended to the run log.
//
//   node scripts/supervise.mjs decisions --max-hours 6.5
//
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const MAX_RESTARTS = 50;
const RESTART_DELAY_MS = 10_000;
const root = process.cwd();
const args = process.argv.slice(2);

function localIso(d = new Date()) {
  const off = -d.getTimezoneOffset();
  const pad = (n) => String(Math.floor(Math.abs(n))).padStart(2, '0');
  const sign = off >= 0 ? '+' : '-';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(off / 60)}:${pad(off % 60)}`;
}

function currentLog() {
  const pointer = join(root, '.arena', 'state', 'current-run.json');
  if (!existsSync(pointer)) return undefined;
  const { runId } = JSON.parse(readFileSync(pointer, 'utf8'));
  return join(root, 'runs', `${runId}.log`);
}

function note(message) {
  const line = `${localIso()} ${'arena'.padEnd(9)} ${message}`;
  console.log(line);
  const log = currentLog();
  if (log) appendFileSync(log, `${line}\n`);
}

function runOnce() {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/runners/cli/main.ts', 'night', ...args], { cwd: root, stdio: 'inherit' });
    child.on('exit', (code, signal) => resolve({ code, signal }));
  });
}

for (let restarts = 0; ; restarts++) {
  const { code, signal } = await runOnce();
  if (code === 0) break;
  note(`PROCESS_STOPPED (supervisor detected exit code=${code ?? 'none'}${signal ? ` signal=${signal}` : ''})`);
  if (restarts >= MAX_RESTARTS) {
    note(`SUPERVISOR_GAVE_UP after ${restarts} restarts`);
    process.exit(1);
  }
  await new Promise((r) => setTimeout(r, RESTART_DELAY_MS));
  note(`SUPERVISOR_RESTART ${restarts + 1}`);
}
