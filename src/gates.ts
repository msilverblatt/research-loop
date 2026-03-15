import type { ExperimentContext } from './types.js';
import type { ExperimentStateManager } from './state.js';

export function checkPreviousConcluded(state: ExperimentStateManager): void {
  const current = state.current();
  if (current && current.status !== 'completed' && current.status !== 'cancelled') {
    throw new Error(
      `Previous experiment "${current.id}" has not been concluded (status: ${current.status}). ` +
      `Complete or cancel the current experiment before starting a new one.`
    );
  }
}

export function checkChangeDetected(
  hook: ((ctx: ExperimentContext) => boolean) | undefined,
  ctx: ExperimentContext,
): void {
  if (!hook) return; // default: trust the agent

  const changed = hook(ctx);
  if (!changed) {
    throw new Error(
      'No change detected from baseline. Something must be different before running an experiment. ' +
      'Make a modification and try again.'
    );
  }
}
