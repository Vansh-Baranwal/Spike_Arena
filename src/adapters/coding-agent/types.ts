/** One unit of coding work handed to a coding agent. */
export interface BuildTask {
  /** The git worktree the agent works in. It may only change files there. */
  worktree: string;
  prompt: string;
  timeoutSec: number;
  /** Where the prompt, stdout and stderr of this attempt are stored. */
  logDir: string;
  attempt: number;
  /** Only answer: no files, no commands. For prompts that contain text from outside. */
  answerOnly?: boolean;
}

export interface BuildResult {
  exitCode: number;
  timedOut: boolean;
  durationMs: number;
  outcome: string;
  finalText: string;
  /** "profile/model" that did the work. */
  model: string;
  sessionId?: string;
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  /** Why the agent itself stopped early (model unreachable, time limit), when it says so. */
  error?: string;
  toolCalls?: number;
  stdoutPath: string;
  stderrPath: string;
}

/** Anything that can turn a prompt into code changes inside a worktree. Tirion is the default. */
export interface CodingAgent {
  build(task: BuildTask): Promise<BuildResult>;
}
