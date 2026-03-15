import { workflow, StepResult, resource, prompt } from 'protomcp';
import type { ToolContext } from 'protomcp';
import { z } from 'zod';

import type { ResearchLoopOptions, ExperimentContext, ExperimentSummary } from './types.js';
import { mergeProposeSchema, mergeRunSchema, mergeConcludeSchema } from './schema.js';
import { ExperimentStateManager } from './state.js';
import { checkPreviousConcluded, checkChangeDetected } from './gates.js';
import { buildPluginResources } from './resources.js';
import { buildPluginPrompts } from './prompts.js';

export function researchLoop(options: ResearchLoopOptions): void {
  const {
    name,
    description,
    hooks,
    allowDuring,
    blockDuring,
    maxHistory,
  } = options;

  // Build merged schemas (throws on collision)
  const proposeSchema = mergeProposeSchema(options.proposeSchema);
  const runSchema = mergeRunSchema(options.runSchema);
  const concludeSchema = mergeConcludeSchema(options.concludeSchema);

  // State manager
  const state = new ExperimentStateManager({
    maxHistory,
    startCounter: options.startCounter,
  });

  // Set static baseline if provided
  if (options.baseline !== undefined) {
    state.setBaseline(options.baseline);
  }

  // Resolve getBaseline from hooks or top-level config (sync only)
  const getBaseline = hooks.getBaseline ?? options.getBaseline;

  // Build context helper. mcp is optional (unavailable during onCancel).
  function buildCtx(mcp?: ToolContext): ExperimentContext {
    return {
      experiment: state.current()!,
      history: state.history(),
      baseline: state.baseline(),
      mcp,
    };
  }

  // Register the workflow
  // Note: protomcp's StepOptions.handler is typed as sync (=> StepResult | string)
  // but handleStepCall() awaits the return, so async handlers work at runtime.
  // All hooks in ResearchLoopHooks are sync to match this constraint.
  workflow({
    name,
    description: description ?? `Experiment workflow: ${name}`,
    allowDuring,
    blockDuring,

    steps: {
      propose: {
        description: 'Propose an experiment hypothesis.',
        initial: true,
        next: ['setup_and_run'],
        args: proposeSchema,
        handler: (args: any, ctx: ToolContext) => {
          // Gate: previous experiment must be concluded
          checkPreviousConcluded(state);

          // Resolve dynamic baseline
          if (getBaseline) {
            state.setBaseline(getBaseline());
          }

          // Create experiment
          const { hypothesis, description: desc, ...domainArgs } = args;
          state.create(hypothesis, domainArgs);
          if (desc) state.current()!.description = desc;

          // Domain hook
          if (hooks.onPropose) {
            hooks.onPropose(args, buildCtx(ctx));
          }

          return new StepResult(
            `Experiment ${state.current()!.id} created.\n` +
            `Hypothesis: ${hypothesis}\n\n` +
            `Next: make your changes, then call setup_and_run.`
          );
        },
      },

      setup_and_run: {
        description: 'Execute the experiment. Something must have changed from baseline.',
        next: ['conclude'],
        noCancel: true,
        args: runSchema,
        handler: (args: any, ctx: ToolContext) => {
          // Gate: change detected
          checkChangeDetected(hooks.detectChange, buildCtx(ctx));

          // Transition to running
          state.transition('running');

          // Execute domain runner
          const runResult = hooks.onRun(args, buildCtx(ctx));
          state.setRunResult(runResult);

          // Run evaluation if provided
          if (hooks.onEvaluate) {
            const evalResult = hooks.onEvaluate(runResult, buildCtx(ctx));
            state.setEvalResult(evalResult);
          }

          const resultStr = typeof runResult === 'string'
            ? runResult
            : JSON.stringify(runResult, null, 2);

          return new StepResult(
            `Experiment ${state.current()!.id} complete.\n\n` +
            `Results:\n${resultStr}\n\n` +
            `Next: review the results and call conclude with your verdict.`
          );
        },
      },

      conclude: {
        description: 'Record your conclusion and verdict for this experiment.',
        next: ['promote', 'discard'],
        args: concludeSchema,
        handler: (args: any, ctx: ToolContext) => {
          const { conclusion, verdict } = args;

          // Mark as completed with verdict, but do NOT finalize yet.
          // The experiment stays "current" until promote or discard.
          state.conclude(verdict, conclusion);

          // Domain logging
          if (hooks.onLog) {
            const preview: ExperimentSummary = {
              id: state.current()!.id,
              hypothesis: state.current()!.hypothesis,
              verdict,
              conclusion,
              evalResult: state.current()!.evalResult,
              runResult: state.current()!.runResult,
              timestamp: new Date().toISOString(),
            };
            hooks.onLog(preview, buildCtx(ctx));
          }

          return new StepResult(
            `Experiment ${state.current()!.id} concluded.\n` +
            `Verdict: ${verdict}\n` +
            `Conclusion: ${conclusion}\n\n` +
            `Next: promote to adopt changes, or discard to revert.`
          );
        },
      },

      promote: {
        description: 'Adopt this experiment\'s changes as the new baseline.',
        terminal: true,
        args: z.object({}),
        handler: (_args: any, ctx: ToolContext) => {
          // Finalize: move experiment to history
          const summary = state.finalize()!;

          if (hooks.onPromote) {
            hooks.onPromote(summary, buildCtx(ctx));
          }

          return new StepResult(
            `Experiment ${summary.id} promoted. Changes are now the baseline.`
          );
        },
      },

      discard: {
        description: 'Discard this experiment\'s changes.',
        terminal: true,
        args: z.object({}),
        handler: (_args: any, ctx: ToolContext) => {
          // Finalize: move experiment to history
          const summary = state.finalize()!;

          if (hooks.onDiscard) {
            hooks.onDiscard(summary, buildCtx(ctx));
          }

          return new StepResult(
            `Experiment ${summary.id} discarded. Baseline unchanged.`
          );
        },
      },
    },

    onCancel: (currentStep) => {
      // Note: onCancel does not receive a ToolContext from protomcp.
      // Hooks called here get ctx.mcp = undefined.
      state.cancel();
      const summary = state.finalize();

      if (summary && hooks.onLog) {
        hooks.onLog(summary, {
          experiment: { ...summary, status: 'cancelled' } as any,
          history: state.history(),
          baseline: state.baseline(),
          mcp: undefined,
        });
      }

      return `Experiment cancelled during ${currentStep}.`;
    },
  });

  // Register plugin resources
  const pluginResources = buildPluginResources(state, {
    getBaseline,
    onCompare: hooks.onCompare,
  });
  for (const res of pluginResources) {
    resource(res);
  }

  // Register domain resources
  if (options.resources) {
    for (const res of options.resources) {
      resource(res);
    }
  }

  // Register prompts
  const pluginPrompts = buildPluginPrompts(options.prompts);
  for (const p of pluginPrompts) {
    prompt(p);
  }
}
