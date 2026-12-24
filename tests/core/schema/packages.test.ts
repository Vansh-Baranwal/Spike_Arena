import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseDecision } from '../../../src/core/schema/decision.js';

const dir = join(import.meta.dirname, '../../../decisions');
const env = { TARGET_REPO_URL: 'https://github.com/x/target.git' };
const first = readFileSync(join(dir, '01-validation.spike.yaml'), 'utf8');

describe('contender packages', () => {
  it('accepts every decision file in the repo, with pinned versions', () => {
    for (const f of readdirSync(dir)) {
      const d = parseDecision(readFileSync(join(dir, f), 'utf8'), env);
      for (const p of d.contenders.flatMap((c) => c.packages ?? [])) expect(p).toMatch(/.@\d+\.\d+\.\d+$/);
    }
  });

  it.each(['--global', 'zod --force', 'https://evil.example/x.tgz', 'git+ssh://x', '../local', 'zod@1 & calc', 'zod@--x'])('rejects %s', (bad) => {
    expect(() => parseDecision(first.replace('zod@4.6.7', bad), env)).toThrow();
  });
});
