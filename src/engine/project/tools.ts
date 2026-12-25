import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { CheckSpec } from '../checks.js';

const require = createRequire(import.meta.url);
const packageDir = (name: string): string => dirname(require.resolve(`${name}/package.json`));

/** Folder of everything the arena itself has installed. */
export const ARENA_MODULES = dirname(packageDir('vitest'));

/** The arena's own files inside a copy of someone's project. The dot keeps the project's own tools away from it. */
export const COURSE = '.arena-course';
export const COURSE_FILES = {
  contract: `${COURSE}/contract.arena.ts`,
  holdout: `${COURSE}/holdout.arena.ts`,
  bench: `${COURSE}/bench.ts`,
  runner: `${COURSE}/run.ts`,
  config: `${COURSE}/vitest.config.mjs`,
} as const;

/** Projects bring their own test runner or none; the arena's tests always run with the arena's vitest. */
export const vitestCheck = (name: 'contract' | 'holdout'): CheckSpec => ({
  name,
  cmd: 'node',
  args: [join(packageDir('vitest'), 'vitest.mjs'), 'run', '--config', COURSE_FILES.config, '--root', '.', name],
  timeoutMs: 300_000,
});

export const TSX_URL = pathToFileURL(require.resolve('tsx')).href;

/** Resolves imports the way the project's tsconfig says, "@/..." included. */
export const VITEST_CONFIG = `// Written by Spike Arena.
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
const ts = createRequire(${JSON.stringify(import.meta.url)})('typescript');
const root = process.cwd();
const file = ['tsconfig.app.json', 'tsconfig.json'].map((f) => root + '/' + f).find((f) => existsSync(f));
const options = file ? ts.parseJsonConfigFileContent(ts.readConfigFile(file, ts.sys.readFile).config, ts.sys, root).options : { allowJs: true };
const likeTypeScript = {
  name: 'arena-resolve',
  enforce: 'pre',
  resolveId(source, importer) {
    if (!importer || source.startsWith('\\0') || source.startsWith('node:')) return null;
    const found = ts.resolveModuleName(source, importer.split('?')[0], { ...options, allowJs: true }, ts.sys).resolvedModule;
    return found && !found.isExternalLibraryImport && !found.extension.startsWith('.d') ? found.resolvedFileName : null;
  },
};
export default {
  root,
  plugins: [likeTypeScript],
  css: { postcss: {} },
  test: { globals: true, environment: 'node', watch: false, include: ['${COURSE}/*.arena.ts'], exclude: [] },
};
`;

/** Prints the size in bytes of the entry file and everything it needs, bundled and minified. */
export const bundleArgs = (entry: string): string[] => [
  '--input-type=module',
  '-e',
  `import { build } from ${JSON.stringify(pathToFileURL(require.resolve('esbuild')).href)};
const r = await build({ entryPoints: [process.argv[1]], bundle: true, minify: true, platform: 'node', format: 'esm', write: false, logLevel: 'error' });
console.log(r.outputFiles[0].contents.byteLength);`,
  entry,
];
