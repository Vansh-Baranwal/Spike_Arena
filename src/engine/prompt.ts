import type { Decision } from '../core/schema/decision.js';

export const MAX_FEEDBACK_CHARS = 6000;

/** Where a decision's seam lives in the target repo. */
export interface Seam {
  name: string;
  interfaceFile: string;
  implFile: string;
}

/** src/validation/index.ts -> { name: "validation", implFile: "src/validation/impl.ts" } */
export function seamOf(decision: Decision): Seam {
  const parts = decision.target.interface.split('/');
  const dir = parts.slice(0, -1).join('/');
  const name = parts.at(-2) ?? decision.id;
  return { name, interfaceFile: decision.target.interface, implFile: `${dir}/impl.ts` };
}

/** Keeps the end of long feedback, where test runners print their summary. */
export function truncateFeedback(text: string, max = MAX_FEEDBACK_CHARS): string {
  return text.length <= max ? text : `[...truncated...]\n${text.slice(text.length - max)}`;
}

/**
 * The contender prompt (docs/TIRION_PROMPTS.md). Identical for every contender except the brief and,
 * on retries, the feedback block.
 */
export function buildContenderPrompt(decision: Decision, contenderId: string, retryFeedback?: string): string {
  const contender = decision.contenders.find((c) => c.id === contenderId);
  if (!contender) throw new Error(`unknown contender ${contenderId} in decision ${decision.id}`);
  const seam = seamOf(decision);
  const packages = contender.packages ?? [];
  const lines = [
    'You are implementing ONE option for an engineering decision, inside this git worktree only.',
    `Decision: ${decision.question}`,
    `Your option: ${contender.id} - ${contender.brief}`,
    'Rules:',
    `- Implement the interface in ${seam.interfaceFile} so that ALL tests in ${decision.target.contract_tests} pass.`,
    `- Put your implementation in ${seam.implFile}. That file (and package.json/package-lock.json for dependencies) is all you may change.`,
    `- ${seam.implFile} is an empty placeholder right now. Replace all of it; this task always requires writing code.`,
    '- Do NOT edit the interface file, the contract tests, the holdout tests or anything under bench/.',
    packages.length > 0
      ? `- Already installed for you: ${packages.join(', ')}. Do not run npm install.`
      : '- All project dependencies are already installed.',
    '- Do NOT add dependencies other than the ones your option requires. If one is really missing, pin it and name the registry:',
    '  npm install --save-exact <name>@<version> --registry=https://registry.npmjs.org (any other form is blocked).',
    '- Write clean, maintainable TypeScript. Code is checked by SonarQube; avoid code smells, duplication and',
    '  security hotspots. Keep functions small.',
    '- Run the tests (npx vitest run tests) and the typecheck (npx tsc --noEmit) before you finish. Fix failures yourself.',
    '- When done, print a one-paragraph summary of what you built and any trade-offs.',
  ];
  if (retryFeedback) {
    lines.push('', 'Your previous attempt did not qualify. Fix exactly this:', truncateFeedback(retryFeedback));
  }
  return `${lines.join('\n')}\n`;
}
