import { describe, it, expect } from 'vitest';
import { parseArgs } from '../../src/runners/cli/args.js';

describe('parseArgs', () => {
  it('returns help for empty argv', () => {
    const result = parseArgs([]);
    expect(result.command).toBe('help');
    expect(result.args).toEqual([]);
  });

  it('returns help for --help', () => {
    const result = parseArgs(['--help']);
    expect(result.command).toBe('help');
  });

  it('returns help for -h', () => {
    const result = parseArgs(['-h']);
    expect(result.command).toBe('help');
  });

  it('returns help for help command', () => {
    const result = parseArgs(['help']);
    expect(result.command).toBe('help');
  });

  it('parses doctor command', () => {
    const result = parseArgs(['doctor']);
    expect(result.command).toBe('doctor');
    expect(result.args).toEqual([]);
  });

  it('parses run command', () => {
    const result = parseArgs(['run', 'decisions/foo.spike.yaml']);
    expect(result.command).toBe('run');
    expect(result.args).toEqual(['decisions/foo.spike.yaml']);
  });

  it('parses night command', () => {
    const result = parseArgs(['night', 'decisions/']);
    expect(result.command).toBe('night');
    expect(result.args).toEqual(['decisions/']);
  });

  it('parses resume command', () => {
    const result = parseArgs(['resume', 'run-123']);
    expect(result.command).toBe('resume');
    expect(result.args).toEqual(['run-123']);
  });

  it('parses report command', () => {
    const result = parseArgs(['report', 'run-123']);
    expect(result.command).toBe('report');
    expect(result.args).toEqual(['run-123']);
  });

  it('returns unknown for unrecognized command', () => {
    const result = parseArgs(['unknown-cmd']);
    expect(result.command).toBe('unknown');
    expect(result.args).toEqual(['unknown-cmd']);
  });

  it('returns unknown with all args for unrecognized command', () => {
    const result = parseArgs(['foo', 'bar', 'baz']);
    expect(result.command).toBe('unknown');
    expect(result.args).toEqual(['foo', 'bar', 'baz']);
  });
});