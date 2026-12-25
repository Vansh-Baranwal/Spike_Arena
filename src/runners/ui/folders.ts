import { readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, parse } from 'node:path';
import { existsSync } from 'node:fs';
import { isCode, isTest } from '../../engine/project/survey.js';

export interface Folder {
  path: string;
  /** Empty at the top of a drive. */
  up: string;
  /** Has a package.json, so it can be a project. */
  project: boolean;
  folders: string[];
  files: string[];
  /** Other places to start from. */
  drives: string[];
}

const HIDDEN = /^(?:\.|\$|node_modules$|System Volume Information$)/;

const drives = (): string[] => (process.platform === 'win32' ? [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map((d) => `${d}:\\`).filter((d) => existsSync(d)) : ['/']);

/** One folder of this computer, for choosing a project or a part of it. Names only, never contents. */
export async function listFolder(path: string, withFiles: boolean): Promise<Folder> {
  const at = path && isAbsolute(path) ? join(path, '.') : homedir();
  const entries = await readdir(at, { withFileTypes: true }).catch(() => {
    throw new Error(`The folder ${at} cannot be opened.`);
  });
  const names = (keep: (e: (typeof entries)[number]) => boolean): string[] => entries.filter(keep).map((e) => e.name).sort((a, b) => a.localeCompare(b));
  return {
    path: at,
    up: parse(at).root === at ? '' : dirname(at),
    project: entries.some((e) => e.name === 'package.json'),
    folders: names((e) => e.isDirectory() && !HIDDEN.test(e.name)),
    files: withFiles ? names((e) => e.isFile() && isCode(e.name) && !isTest(e.name)) : [],
    drives: drives(),
  };
}
