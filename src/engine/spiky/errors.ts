export class SpikyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SpikyError';
  }
}

/** Spiky understood, and the answer is that this cannot be tested. */
export class NotTestableError extends SpikyError {}

/** Nothing is wrong with the question: the model cannot be used right now. */
export class ProviderError extends SpikyError {}
