export { 
  transitionDecision, 
  transitionContender, 
  isTerminal, 
  isTerminalDecisionState, 
  isTerminalContenderState, 
  idempotencyKey,
  IllegalTransitionError 
} from './machine.js';
export type { 
  DecisionState, 
  ContenderState, 
  DecisionEvent, 
  ContenderEvent, 
  Budget 
} from './machine.js';