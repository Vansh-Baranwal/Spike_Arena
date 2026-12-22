export interface ParsedArgs {
  command: 'help' | 'doctor' | 'run' | 'night' | 'resume' | 'report' | 'unknown';
  args: string[];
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
    default:
      return { command: 'unknown', args: argv };
  }
}