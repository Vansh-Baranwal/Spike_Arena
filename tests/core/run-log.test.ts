import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { promises as fs } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { formatLine, toLocalIso, redactSecrets, createRunLog } from '../../src/core/log/run-log.js';

const TEST_DIR = path.join(tmpdir(), 'spike-arena-test-' + Date.now());

describe('run-log', () => {
  beforeEach(async () => {
    await fs.rm(TEST_DIR, { recursive: true, force: true });
    await fs.mkdir(TEST_DIR, { recursive: true });
  });

  afterEach(async () => {
    await fs.rm(TEST_DIR, { recursive: true, force: true });
  });

  describe('toLocalIso', () => {
    it('formats date with local timezone offset', () => {
      const date = new Date('2026-12-21T16:34:11.000Z'); // 22:04:11+05:30
      const result = toLocalIso(date);
      expect(result).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
    });

    it('handles different timezones', () => {
      const date = new Date('2026-06-15T12:00:00.000Z');
      const result = toLocalIso(date);
      expect(result).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
    });
  });

  describe('formatLine', () => {
    it('pads component to 9 characters', () => {
      const date = new Date('2026-12-21T16:34:11.000Z');
      const line = formatLine(date, 'arena', 'test message');
      // Component should be padded to 9 chars: timestamp(25) + space + arena(5) + 4 spaces + space + message
      expect(line).toMatch(/^.{25} arena     test message$/);
    });

    it('handles long component names', () => {
      const date = new Date('2026-12-21T16:34:11.000Z');
      const line = formatLine(date, 'referee', 'test message');
      // referee(7) + 2 spaces padding + space separator = 3 spaces after referee in pattern
      expect(line).toMatch(/^.{25} referee   test message$/);
    });
  });

  describe('redactSecrets', () => {
    it('redacts TOKEN values', () => {
      const result = redactSecrets('API_TOKEN=mysecretvalue');
      expect(result).toBe('API_TOKEN=***');
    });

    it('redacts KEY values', () => {
      const result = redactSecrets('API_KEY=mysecretvalue');
      expect(result).toBe('API_KEY=***');
    });

    it('redacts SECRET values', () => {
      const result = redactSecrets('API_SECRET=mysecretvalue');
      expect(result).toBe('API_SECRET=***');
    });

    it('does not redact non-secret vars', () => {
      const result = redactSecrets('API_URL=https://api.example.com');
      expect(result).toBe('API_URL=https://api.example.com');
    });

    it('redacts values of env vars ending in _KEY from message', () => {
      const originalKey = process.env.TEST_API_KEY;
      process.env.TEST_API_KEY = 'secretkey123';
      try {
        const message = `TEST_API_KEY=${process.env.TEST_API_KEY} other=data`;
        const result = redactSecrets(message);
        expect(result).toBe('TEST_API_KEY=*** other=data');
      } finally {
        if (originalKey === undefined) {
          delete process.env.TEST_API_KEY;
        } else {
          process.env.TEST_API_KEY = originalKey;
        }
      }
    });
  });

  describe('createRunLog', () => {
    it('creates log directory if it does not exist', async () => {
      const newDir = path.join(TEST_DIR, 'new-logs');
      const log = await createRunLog({ dir: newDir, runId: 'test-run' });
      await log.event('test', 'hello');
      
      const content = await fs.readFile(path.join(newDir, 'test-run.log'), 'utf8');
      expect(content).toContain('hello');
    });

    it('appends events in order', async () => {
      const log = await createRunLog({ dir: TEST_DIR, runId: 'test-run' });
      await log.event('comp1', 'first');
      await log.event('comp2', 'second');
      await log.event('comp3', 'third');
      
      const content = await fs.readFile(path.join(TEST_DIR, 'test-run.log'), 'utf8');
      const lines = content.trim().split('\n');
      expect(lines).toHaveLength(3);
      expect(lines[0]).toContain('first');
      expect(lines[1]).toContain('second');
      expect(lines[2]).toContain('third');
    });

    it('redacts secrets in logged messages', async () => {
      const log = await createRunLog({ dir: TEST_DIR, runId: 'test-run' });
      await log.event('test', 'API_TOKEN=mysecret');
      
      const content = await fs.readFile(path.join(TEST_DIR, 'test-run.log'), 'utf8');
      expect(content).toContain('API_TOKEN=***');
      expect(content).not.toContain('mysecret');
    });

    it('uses custom time function when provided', async () => {
      const fixedDate = new Date('2026-12-21T16:34:11.000Z');
      const log = await createRunLog({ 
        dir: TEST_DIR, 
        runId: 'test-run',
        now: () => fixedDate 
      });
      await log.event('test', 'hello');
      
      const content = await fs.readFile(path.join(TEST_DIR, 'test-run.log'), 'utf8');
      expect(content).toContain(toLocalIso(fixedDate));
    });
  });
});