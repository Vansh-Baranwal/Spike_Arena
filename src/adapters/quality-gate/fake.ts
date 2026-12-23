import type { GateRef, GateResult, QualityGate } from './types.js';

/** Test double for the quality gate. */
export class FakeQualityGate implements QualityGate {
  readonly calls: GateRef[] = [];

  constructor(private readonly script: (ref: GateRef, callIndex: number) => Partial<GateResult> = () => ({})) {}

  get callCount(): number {
    return this.calls.length;
  }

  async check(ref: GateRef): Promise<GateResult> {
    this.calls.push(ref);
    const partial = this.script(ref, this.calls.length - 1);
    const status = partial.status ?? 'OK';
    return {
      passed: status === 'OK',
      status,
      conditions: [],
      issues: [],
      rawRef: 'fake',
      cognitiveComplexity: 3,
      ...partial,
    };
  }
}
