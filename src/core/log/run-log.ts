import { promises as fs } from 'node:fs';
import { existsSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';


/**
 * Converts a Date to an ISO string with local timezone offset.
 * Example: 2026-12-21T22:04:11+05:30
 */
export function toLocalIso(date: Date): string {
  const offsetMinutes = -date.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const absMinutes = Math.abs(offsetMinutes);
  const hours = String(Math.floor(absMinutes / 60)).padStart(2, '0');
  const minutes = String(absMinutes % 60).padStart(2, '0');
  
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours24 = String(date.getHours()).padStart(2, '0');
  const mins = String(date.getMinutes()).padStart(2, '0');
  const secs = String(date.getSeconds()).padStart(2, '0');
  
  return `${year}-${month}-${day}T${hours24}:${mins}:${secs}${sign}${hours}:${minutes}`;
}

/**
 * Formats a log line with timestamp, component (padded to 9 chars), and message.
 */
export function formatLine(date: Date, component: string, message: string): string {
  const timestamp = toLocalIso(date);
  const paddedComponent = component.padEnd(9);
  return `${timestamp} ${paddedComponent} ${message}`;
}

/**
 * Redacts secret values from a message.
 * Any environment variable whose name ends in _TOKEN, _KEY, or _SECRET
 * has its value replaced with ***. This is a simple heuristic that works
 * for common secret patterns in logs.
 */
export function redactSecrets(message: string): string {
  // Pattern matches VAR_NAME=value where VAR_NAME ends with _TOKEN, _KEY, or _SECRET
  const secretPattern = /(\b[A-Z_]+(?:_TOKEN|_KEY|_SECRET)\s*=\s*)([^\s]+)/g;
  return message.replace(secretPattern, (_, prefix) => `${prefix}***`);
}

/**
 * Creates an append-only run logger.
 * @param dir - Directory to write log files
 * @param runId - Unique identifier for this run
 * @param now - Optional function to get current time (for testing)
 * @returns Object with event method to log events
 */
export async function createRunLog(
  options: { dir: string; runId: string; now?: () => Date }
): Promise<{ event(component: string, message: string): Promise<void> }> {
  const { dir, runId, now = () => new Date() } = options;
  
  // Ensure directory exists
  if (!existsSync(dir)) {
    await fs.mkdir(dir, { recursive: true });
  }
  
  const logPath = path.join(dir, `${runId}.log`);
  
  return {
    async event(component: string, message: string): Promise<void> {
      const date = now();
      const line = formatLine(date, component, message);
      const redacted = redactSecrets(line);
      await fs.appendFile(logPath, redacted + os.EOL, 'utf8');
    }
  };
}