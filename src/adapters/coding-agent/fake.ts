import type { BuildResult, BuildTask, CodingAgent } from './types.js';

/** Test double: returns scripted results and records every call. */
export class FakeCodingAgent implements CodingAgent {
  readonly calls: BuildTask[] = [];

  constructor(private readonly script: (task: BuildTask, callIndex: number) => Promise<Partial<BuildResult>> | Partial<BuildResult> = () => ({})) {}

  get callCount(): number {
    return this.calls.length;
  }

  async build(task: BuildTask): Promise<BuildResult> {
    this.calls.push(task);
    const partial = await this.script(task, this.calls.length - 1);
    return {
      exitCode: 0,
      timedOut: false,
      durationMs: 1000,
      outcome: 'completed',
      finalText: 'done',
      model: 'fake/model',
      stdoutPath: `${task.logDir}/fake.json`,
      stderrPath: `${task.logDir}/fake.err.txt`,
      ...partial,
    };
  }
}
