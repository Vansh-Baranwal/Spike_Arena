import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, posix, relative, resolve } from 'node:path';
import ts from 'typescript';
import { ScoutError } from '../scout/errors.js';

const CODE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const TEST = /(?:\.|\/|^)(?:test|spec|__tests__|__mocks__)(?:\.|\/)/;
const MAX_FILES = 4000;

export const isCode = (file: string): boolean => CODE.test(file) && !file.endsWith('.d.ts');
export const isTest = (file: string): boolean => TEST.test(file);
export const isInside = (file: string, target: string): boolean => file === target || file.startsWith(`${target}/`);

/** What the scout knows about the part of a project that is up for change. */
export interface Survey {
  path: string;
  name: string;
  /** Folder or file inside the project, with forward slashes. */
  target: string;
  /** Nothing is there yet: the options build it. */
  isNew: boolean;
  /** The file the rest of the project, and the arena's tests, import. */
  entry: string;
  files: { path: string; text: string }[];
  /** Files outside the target that import it. */
  usedBy: string[];
  packages: string[];
  hasTypes: boolean;
  hasTests: boolean;
}

interface PackageJson {
  dependencies?: Record<string, string>;
  scripts?: Record<string, string>;
  workspaces?: unknown;
}

/** "D:\shop", "src\search\" or an absolute path inside the project -> "src/search" */
export function targetIn(path: string, target: string): string {
  const typed = target.trim();
  const rel = isAbsolute(typed) ? relative(resolve(path), resolve(typed)) : typed;
  const clean = posix.normalize(rel.replace(/\\/g, '/')).replace(/^\.\//, '').replace(/\/$/, '');
  if (!clean || clean === '.') throw new ScoutError('Pick the part of the project to change, not the whole project.');
  if (clean.startsWith('..') || isAbsolute(clean) || /^[a-z]:/i.test(clean)) throw new ScoutError('The target has to be inside the project folder.');
  if (/(?:^|\/)(?:node_modules|\.git|\.arena-course)(?:\/|$)/.test(clean)) throw new ScoutError('That folder is not part of your own code.');
  return clean;
}

export async function readPackage(path: string): Promise<PackageJson> {
  if (!isAbsolute(path)) throw new ScoutError('Give the full address of the project folder, for example D:\\my-shop.');
  if (!(await stat(path).catch(() => undefined))?.isDirectory()) throw new ScoutError(`There is no folder ${path}.`);
  const text = await readFile(join(path, 'package.json'), 'utf8').catch(() => undefined);
  if (text === undefined) throw new ScoutError('No package.json in that folder. For now the arena works on JavaScript and TypeScript projects.');
  try {
    return JSON.parse(text.replace(/^\uFEFF/, '')) as PackageJson;
  } catch {
    throw new ScoutError('The package.json of that project cannot be read.');
  }
}

function compilerOptions(path: string): ts.CompilerOptions {
  const file = ['tsconfig.app.json', 'tsconfig.json'].map((f) => join(path, f)).find((f) => existsSync(f));
  if (!file) return { allowJs: true };
  return { ...ts.parseJsonConfigFileContent(ts.readConfigFile(file, ts.sys.readFile).config, ts.sys, path).options, allowJs: true };
}

/** Which target files each other file imports. */
async function importsInto(path: string, target: string, files: readonly string[]): Promise<Map<string, string[]>> {
  const options = compilerOptions(path);
  const found = new Map<string, string[]>();
  const last = basename(target).replace(/\.\w+$/, '');
  for (const file of files) {
    const text = await readFile(join(path, file), 'utf8').catch(() => '');
    if (!text.includes(last)) continue;
    const hits = ts.preProcessFile(text, true, true).importedFiles.flatMap(({ fileName }) => {
      const to = ts.resolveModuleName(fileName, join(path, file), options, ts.sys).resolvedModule?.resolvedFileName;
      const rel = to ? relative(path, to).replace(/\\/g, '/') : '';
      return isInside(rel, target) ? [rel] : [];
    });
    if (hits.length > 0) found.set(file, hits);
  }
  return found;
}

/** index file, else the only file, else the one the project imports most. */
function entryOf(target: string, code: readonly string[], imports: Map<string, string[]>): string {
  const index = code.find((f) => dirname(f) === target && /^index\./.test(basename(f)));
  if (index) return index;
  const uses = (file: string): number => [...imports.values()].filter((hits) => hits.includes(file)).length;
  const [first, second] = [...code].sort((a, b) => uses(b) - uses(a));
  if (first && (!second || uses(first) > uses(second))) return first;
  throw new ScoutError(`It is not clear which file of ${target} the project uses. Pick one file instead of the folder.`);
}

/** Reads the target and everything around it. `files` are the ones in the snapshot, so nothing secret is among them. */
export async function survey(path: string, typedTarget: string, files: readonly string[]): Promise<Survey> {
  const root = resolve(path);
  const pkg = await readPackage(root);
  const target = targetIn(root, typedTarget);
  const inside = files.filter((f) => isInside(f, target));
  const code = inside.filter((f) => isCode(f) && !isTest(f));
  if (inside.length > 0 && code.length === 0) throw new ScoutError(`There is no JavaScript or TypeScript code in ${target}.`);
  if (code.length === 0 && existsSync(join(root, target))) throw new ScoutError(`${target} is empty or ignored by the project's .gitignore.`);
  const hasTypes = existsSync(join(root, 'tsconfig.json'));
  const isNew = code.length === 0;
  if (isNew && CODE.test(target)) throw new ScoutError(`There is no file ${target}. For something new, give a folder.`);
  const outside = files.filter((f) => isCode(f) && !isInside(f, target)).slice(0, MAX_FILES);
  const imports = isNew ? new Map<string, string[]>() : await importsInto(root, target, outside);
  const test = pkg.scripts?.test ?? '';
  return {
    path: root.replace(/\\/g, '/'),
    name: basename(root),
    target,
    isNew,
    entry: isNew ? `${target}/index.${hasTypes ? 'ts' : 'js'}` : entryOf(target, code, imports),
    files: await Promise.all(code.map(async (f) => ({ path: f, text: await readFile(join(root, f), 'utf8') }))),
    usedBy: [...imports.keys()],
    packages: Object.keys(pkg.dependencies ?? {}),
    hasTypes,
    hasTests: test !== '' && !test.includes('no test specified'),
  };
}
