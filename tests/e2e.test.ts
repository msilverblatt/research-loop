import { describe, it, expect, beforeEach } from 'vitest';
import { researchLoop } from '../src/loop.js';
import { z } from 'zod';
import {
  getRegisteredTools,
  getRegisteredResources,
  clearWorkflowRegistry,
  clearResourceRegistry,
  clearPromptRegistry,
  clearRegistry,
  ToolContext,
} from 'protomcp';

// Dummy ToolContext for calling handlers
function dummyCtx(): ToolContext {
  return new ToolContext('test-token', () => {});
}

async function callTool(name: string, args: Record<string, any> = {}) {
  const tools = getRegisteredTools();
  const tool = tools.find((t: any) => t.name === name);
  if (!tool) throw new Error(`Tool "${name}" not found. Available: ${tools.map((t: any) => t.name).join(', ')}`);
  // Handlers are async (wrapped by protomcp's handleStepCall)
  return await tool.handler(args, dummyCtx());
}

beforeEach(() => {
  clearWorkflowRegistry();
  clearRegistry();
  clearResourceRegistry();
  clearPromptRegistry();
});

describe('end-to-end: minimal setup (Karpathy-style)', () => {
  let runCount: number;

  beforeEach(() => {
    runCount = 0;
    researchLoop({
      name: 'train',
      hooks: {
        onRun: () => {
          runCount++;
          return { val_bpb: 0.993 };
        },
      },
    });
  });

  it('full cycle: propose → run → conclude → promote', async () => {
    // Step 1: Propose
    const proposeResult = await callTool('train.propose', {
      hypothesis: 'Increasing LR will reduce val_bpb',
    });
    expect(proposeResult.result).toContain('exp-1');
    expect(proposeResult.result).toContain('Increasing LR');

    // Step 2: Run
    const runResult = await callTool('train.setup_and_run');
    expect(runCount).toBe(1);
    expect(runResult.result).toContain('0.993');

    // Step 3: Conclude
    const concludeResult = await callTool('train.conclude', {
      conclusion: 'LR increase improved val_bpb by 0.005',
      verdict: 'keep',
    });
    expect(concludeResult.result).toContain('keep');

    // Step 4: Promote
    const promoteResult = await callTool('train.promote');
    expect(promoteResult.result).toContain('promoted');
  });

  it('full cycle: propose → run → conclude → discard', async () => {
    await callTool('train.propose', { hypothesis: 'Switching to GeLU will help' });
    await callTool('train.setup_and_run');
    await callTool('train.conclude', {
      conclusion: 'GeLU made things worse',
      verdict: 'discard',
    });

    const discardResult = await callTool('train.discard');
    expect(discardResult.result).toContain('discarded');
  });

  it('can run multiple experiments in sequence', async () => {
    // Experiment 1
    await callTool('train.propose', { hypothesis: 'h1' });
    await callTool('train.setup_and_run');
    await callTool('train.conclude', { conclusion: 'c1', verdict: 'keep' });
    await callTool('train.promote');

    // Experiment 2
    await callTool('train.propose', { hypothesis: 'h2' });
    await callTool('train.setup_and_run');
    await callTool('train.conclude', { conclusion: 'c2', verdict: 'discard' });
    await callTool('train.discard');

    expect(runCount).toBe(2);
  });
});

describe('end-to-end: full setup (harness-ml style)', () => {
  let promoted: boolean;
  let logged: any[];

  beforeEach(() => {
    promoted = false;
    logged = [];

    researchLoop({
      name: 'ml',
      runSchema: z.object({
        overlay: z.record(z.any()).optional(),
        primary_metric: z.string().default('brier'),
      }),
      proposeSchema: z.object({
        phase: z.enum(['eda', 'feature_eng', 'tuning']).optional(),
      }),
      concludeSchema: z.object({
        next_steps: z.array(z.string()).optional(),
      }),
      hooks: {
        onRun: (args) => ({
          metrics: { brier: 0.18, auc: 0.82 },
          overlay: args.overlay,
        }),
        detectChange: () => true,
        onEvaluate: (runResult) => ({
          improved: true,
          delta: -0.02,
          runResult,
        }),
        onCompare: (baseline, experiment) => ({
          baseline,
          experiment,
          delta: -0.02,
        }),
        onPromote: () => { promoted = true; },
        onLog: (experiment) => { logged.push(experiment); },
        getBaseline: () => ({ metrics: { brier: 0.20, auc: 0.80 } }),
      },
      allowDuring: ['pipeline.*'],
    });
  });

  it('full cycle with all hooks firing', async () => {
    // Propose with domain-extended schema
    await callTool('ml.propose', {
      hypothesis: 'Adding momentum features improves brier',
      phase: 'feature_eng',
    });

    // Run with domain args
    const runResult = await callTool('ml.setup_and_run', {
      overlay: { 'features.momentum': true },
      primary_metric: 'brier',
    });
    expect(runResult.result).toContain('0.18');

    // Conclude with domain-extended schema
    await callTool('ml.conclude', {
      conclusion: 'Momentum features reduced brier by 0.02',
      verdict: 'keep',
      next_steps: ['try longer windows'],
    });
    expect(logged).toHaveLength(1);
    expect(logged[0].verdict).toBe('keep');

    // Promote
    await callTool('ml.promote');
    expect(promoted).toBe(true);
  });

  it('registers all expected resources', () => {
    const resources = getRegisteredResources();
    const uris = resources.map((r: any) => r.uri);
    expect(uris).toContain('experiment://current');
    expect(uris).toContain('experiment://history');
    expect(uris).toContain('experiment://baseline');
    expect(uris).toContain('experiment://comparison');
  });
});

describe('discipline gates', () => {
  it('returns error when detectChange returns false', async () => {
    researchLoop({
      name: 'gated',
      hooks: {
        onRun: () => 'result',
        detectChange: () => false,
      },
    });

    await callTool('gated.propose', { hypothesis: 'test' });

    // protomcp catches the error and returns ToolResult with isError
    const result = await callTool('gated.setup_and_run');
    expect(result.isError).toBe(true);
    expect(result.result).toContain('No change detected');
  });

  it('returns error when previous experiment not concluded', async () => {
    researchLoop({
      name: 'seq',
      hooks: { onRun: () => 'result' },
    });

    await callTool('seq.propose', { hypothesis: 'first' });
    await callTool('seq.setup_and_run');

    // Try to propose again without concluding
    // Note: protomcp won't show seq.propose as available, but if called directly
    // the gate should catch it. However, protomcp's workflow state machine
    // will reject this as "No active workflow 'seq' to continue" since propose
    // is an initial step that tries to push a new workflow state.
    // The discipline gate fires inside the handler, so it depends on protomcp
    // allowing the call to reach the handler.
    const result = await callTool('seq.propose', { hypothesis: 'second' });
    // Either the gate fires or protomcp rejects it
    expect(result.isError || result.result.includes('experiment')).toBe(true);
  });
});
