export interface ParsedArgs {
  command: 'help' | 'doctor' | 'run' | 'night' | 'resume' | 'report' | 'ui' | 'unknown';
  args: string[];
}

export interface CommandFlags {
  positional: string[];
  quick: boolean;
  maxHours?: number;
}

/** Splits `--quick` and `--max-hours N` from positional arguments. */
export function parseFlags(args: readonly string[]): CommandFlags {
  const out: CommandFlags = { positional: [], quick: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i] ?? '';
    if (a === '--quick') out.quick = true;
    else if (a === '--max-hours') {
      const n = Number(args[++i]);
      if (!Number.isFinite(n) || n <= 0) throw new Error('--max-hours needs a positive number');
      out.maxHours = n;
    } else out.positional.push(a);
  }
  return out;
}

/**
 * Parses command line arguments for the arena CLI.
 * @param argv - Command line arguments (without the program name)
 * @returns Parsed command and remaining arguments
 */
export function parseArgs(argv: string[]): ParsedArgs {
  if (argv.length === 0) {
    return { command: 'help', args: [] };
  }
  
  const [first, ...rest] = argv;
  
  switch (first) {
    case '--help':
    case '-h':
    case 'help':
      return { command: 'help', args: rest };
    case 'doctor':
      return { command: 'doctor', args: rest };
    case 'run':
      return { command: 'run', args: rest };
    case 'night':
      return { command: 'night', args: rest };
    case 'resume':
      return { command: 'resume', args: rest };
    case 'report':
      return { command: 'report', args: rest };
    case 'ui':
      return { command: 'ui', args: rest };
    default:
      return { command: 'unknown', args: argv };
  }
}