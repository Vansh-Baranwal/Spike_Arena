export class ScoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScoutError';
  }
}

/** The scout understood, and the answer is that this cannot be tested. */
export class NotTestableError extends ScoutError {}

/** Nothing is wrong with the question: the model cannot be used right now. */
export class ProviderError extends ScoutError {}
