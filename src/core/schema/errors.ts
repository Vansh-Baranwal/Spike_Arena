/**
 * Error class for decision file parsing and validation errors.
 * Collects multiple validation errors and formats them as "path: message" lines.
 */
export class DecisionError extends Error {
  readonly errors: string[];

  constructor(errors: string[]) {
    const message = errors.join('\n');
    super(message);
    this.name = 'DecisionError';
    this.errors = errors;
  }

  /**
   * Returns the formatted error message with each error on a new line.
   */
  toString(): string {
    return this.errors.join('\n');
  }
}