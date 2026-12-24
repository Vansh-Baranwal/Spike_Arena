import { stat } from 'node:fs/promises';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { realExec } from '../../adapters/process.js';
import { configFromEnv, decisionFilesIn, loadEnvFile, regenerateReport, runQueue } from '../arena.js';
import { serveUi } from '../ui/server.js';
import { parseArgs, parseFlags } from './args.js';
import { doctor } from './doctor.js';

const USAGE = `
Usage: arena <command> [args...]

Commands:
  doctor                              Check node, git, gh, tirion, SonarQube settings, target repo, disk
  run <decision.yaml> [--quick]       Run one decision in the foreground (Day Mode)
  night <decisions-dir> [--max-hours N]  Durable overnight queue (Night Mode); restarting it resumes
  resume [run-id]                     Resume the latest unfinished run (or the given one)
  report <run-id>                     Regenerate report.md, report.html and ADRs from saved evidence
  ui [port]                           Open the arena screen on this computer (default port 4173)
  help                                Show this help
`;

function printUsage(): void {
  console.log(USAGE.trim());
}

async function isDir(p: string): Promise<boolean> {
  return (await stat(p).catch(() => undefined))?.isDirectory() ?? false;
}

export async function main(argv: string[] = process.argv.slice(2), root = process.cwd()): Promise<number> {
  loadEnvFile(`${root}/.env`);
  const parsed = parseArgs(argv);
  const cfg = configFromEnv(root);
  const flags = parseFlags(parsed.args);
  switch (parsed.command) {
    case 'help':
      printUsage();
      return 0;
    case 'doctor': {
      const checks = await doctor(cfg, realExec);
      for (const c of checks) console.log(`${c.ok ? 'OK  ' : 'FAIL'} ${c.name.padEnd(26)} ${c.detail}`);
      return checks.every((c) => c.ok) ? 0 : 1;
    }
    case 'run': {
      const file = flags.positional[0];
      if (!file) return usageError('run needs a decision file');
      const res = await runQueue(cfg, { mode: 'day', decisionFiles: [file], quick: flags.quick });
      console.log(`run ${res.runId} finished. Report: ${res.report ?? 'none'}`);
      return 0;
    }
    case 'night': {
      const dir = flags.positional[0] ?? 'decisions';
      if (!(await isDir(dir))) return usageError(`${dir} is not a directory`);
      const opts: Parameters<typeof runQueue>[1] = { mode: 'night', decisionFiles: await decisionFilesIn(dir), quick: flags.quick };
      if (flags.maxHours !== undefined) opts.maxHours = flags.maxHours;
      const res = await runQueue(cfg, opts);
      console.log(`night run ${res.runId} finished. Report: ${res.report ?? 'none'}`);
      return 0;
    }
    case 'resume': {
      const opts: Parameters<typeof runQueue>[1] = { mode: 'night', decisionFiles: [], quick: false, resumeOnly: true };
      const id = flags.positional[0];
      if (id) opts.runId = id;
      const res = await runQueue(cfg, opts);
      console.log(`run ${res.runId} finished. Report: ${res.report ?? 'none'}`);
      return 0;
    }
    case 'report': {
      const id = flags.positional[0];
      if (!id) return usageError('report needs a run id');
      console.log(await regenerateReport(cfg, id));
      return 0;
    }
    case 'ui': {
      const ui = await serveUi(cfg, Number(flags.positional[0] ?? 4173));
      console.log(`The arena is open at ${ui.url}  (Ctrl+C closes it)`);
      await new Promise((resolve) => ui.server.once('close', resolve));
      return 0;
    }
    case 'unknown':
      return usageError(`Unknown command: ${parsed.args[0] ?? ''}`);
  }
}

function usageError(message: string): number {
  console.error(message);
  printUsage();
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    },
  );
}
