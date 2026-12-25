import * as z from 'zod';
import type { ExecFn } from '../process.js';

export interface BenchBatchRequest {
  worktree: string;
  seam: string;
  scenario: string;
  runs: number;
  warmup: number;
  seed: number;
  /** Where the runner file is, when it is not bench/run.ts, and the tsx that starts it. */
  script?: string;
  loader?: string;
}

export interface BenchBatch {
  samplesMs: number[];
  heapUsedMb: number;
  opsPerRun: number;
}

export interface Bench {
  runBatch(req: BenchBatchRequest): Promise<BenchBatch>;
}

const BatchSchema = z.object({
  samplesMs: z.array(z.number().nonnegative()).min(1),
  heapUsedMb: z.number().nonnegative(),
  opsPerRun: z.number().positive(),
});

export class BenchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BenchError';
  }
}

/** Parses the single JSON line the target repo's bench/run.ts prints. */
export function parseBenchOutput(stdout: string): BenchBatch {
  const line = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .reverse()
    .find((l) => l.startsWith('{'));
  if (!line) throw new BenchError('benchmark printed no JSON line');
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    throw new BenchError(`benchmark output is not JSON: ${line.slice(0, 200)}`);
  }
  const parsed = BatchSchema.safeParse(raw);
  if (!parsed.success) {
    throw new BenchError(`benchmark output is invalid: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }
  return parsed.data;
}

/** Runs one benchmark batch in a child process with a timeout and a scrubbed environment. */
export class BenchRunner implements Bench {
  constructor(
    private readonly exec: ExecFn,
    private readonly timeoutMs: number,
    private readonly env: NodeJS.ProcessEnv,
  ) {}

  async runBatch(req: BenchBatchRequest): Promise<BenchBatch> {
    const args = [
      '--expose-gc',
      '--import',
      req.loader ?? 'tsx',
      req.script ?? 'bench/run.ts',
      '--seam',
      req.seam,
      '--scenario',
      req.scenario,
      '--runs',
      String(req.runs),
      '--warmup',
      String(req.warmup),
      '--seed',
      String(req.seed),
    ];
    const res = await this.exec('node', args, { cwd: req.worktree, timeoutMs: this.timeoutMs, env: this.env });
    if (res.timedOut) throw new BenchError(`benchmark ${req.scenario} timed out after ${this.timeoutMs} ms`);
    if (res.code !== 0) throw new BenchError(`benchmark ${req.scenario} exited ${res.code}: ${res.stderr.trim().slice(0, 300)}`);
    return parseBenchOutput(res.stdout);
  }
}

/** Test double with a call counter. */
export class FakeBench implements Bench {
  readonly calls: BenchBatchRequest[] = [];

  constructor(private readonly script: (req: BenchBatchRequest) => BenchBatch) {}

  get callCount(): number {
    return this.calls.length;
  }

  async runBatch(req: BenchBatchRequest): Promise<BenchBatch> {
    this.calls.push(req);
    return this.script(req);
  }
}
