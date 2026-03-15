import type { ExperimentStateManager } from './state.js';
import type { ResearchLoopHooks, ExperimentSummary } from './types.js';

interface ResourceDef {
  uri: string;
  name: string;
  description: string;
  mimeType?: string;
  handler: (uri: string) => string | { uri: string; text?: string };
}

interface ResourceHooks {
  getBaseline?: ResearchLoopHooks['getBaseline'];
  onCompare?: ResearchLoopHooks['onCompare'];
}

export function buildPluginResources(
  state: ExperimentStateManager,
  hooks: ResourceHooks,
): ResourceDef[] {
  const resources: ResourceDef[] = [
    {
      uri: 'experiment://current',
      name: 'Current Experiment',
      description: 'The currently active experiment state, including hypothesis and status.',
      mimeType: 'application/json',
      handler: () => JSON.stringify(state.current(), null, 2),
    },
    {
      uri: 'experiment://history',
      name: 'Experiment History',
      description: 'Previous experiments relative to the current baseline, most recent first.',
      mimeType: 'application/json',
      handler: () => JSON.stringify(state.history(), null, 2),
    },
  ];

  if (hooks.getBaseline) {
    resources.push({
      uri: 'experiment://baseline',
      name: 'Baseline State',
      description: 'The current baseline state as defined by the domain.',
      mimeType: 'application/json',
      handler: () => JSON.stringify(state.baseline(), null, 2),
    });
  }

  if (hooks.onCompare) {
    const onCompare = hooks.onCompare;
    resources.push({
      uri: 'experiment://comparison',
      name: 'Experiment Comparison',
      description: 'Baseline vs current experiment results. Available after setup_and_run.',
      mimeType: 'application/json',
      handler: () => {
        const current = state.current();
        if (!current || !current.runResult) {
          return JSON.stringify(null, null, 2);
        }
        const experimentSummary: ExperimentSummary = {
          id: current.id,
          hypothesis: current.hypothesis,
          verdict: current.verdict,
          conclusion: '',
          runResult: current.runResult,
          evalResult: current.evalResult,
          timestamp: new Date().toISOString(),
        };
        const comparison = onCompare(
          state.baseline(),
          experimentSummary,
          { experiment: current, history: [], baseline: state.baseline() },
        );
        return JSON.stringify(comparison, null, 2);
      },
    });
  }

  return resources;
}
