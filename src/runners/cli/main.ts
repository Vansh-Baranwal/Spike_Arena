import { parseArgs } from './args.js';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

const USAGE = `
Usage: arena <command> [args...]

Commands:
  help       Show this help message
  doctor     Check environment and dependencies (not implemented yet)
  run        Run a single decision (Day Mode) (not implemented yet)
  night      Run overnight queue (Night Mode) (not implemented yet)
  resume     Resume a stopped run (not implemented yet)
  report     Generate report from completed run (not implemented yet)
`;

function printUsage(): void {
  console.log(USAGE.trim());
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  const parsed = parseArgs(argv);
  
  switch (parsed.command) {
    case 'help':
      printUsage();
      return 0;
    case 'doctor':
    case 'run':
    case 'night':
    case 'resume':
    case 'report':
      console.error(`
Command '${parsed.command}' is not implemented yet.
`);
      printUsage();
      return 1;
    case 'unknown':
      console.error(`
Unknown command: ${parsed.args[0]}
`);
      printUsage();
      return 2;
  }
}

// Allow running directly with `node --import tsx src/runners/cli/main.ts`
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const exitCode = await main();
  process.exit(exitCode);
}