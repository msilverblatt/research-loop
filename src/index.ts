// research-loop: agentic experimentation protocol
// Plugin for protomcp that provides domain-agnostic experiment discipline.

export { researchLoop } from './loop.js';

export type {
  ResearchLoopOptions,
  ResearchLoopHooks,
  ExperimentContext,
  ExperimentSummary,
  ExperimentState,
  Verdict,
  ExperimentStatus,
} from './types.js';

export { VERDICTS, STATUSES } from './types.js';

// Re-export StepResult from protomcp for convenience
export { StepResult } from 'protomcp';
