import { describe, it, expect, beforeEach } from 'vitest';
import { researchLoop } from '../src/loop.js';
import { z } from 'zod';
import {
  getRegisteredWorkflows,
  clearWorkflowRegistry,
  getRegisteredResources,
  clearResourceRegistry,
  getRegisteredPrompts,
  clearPromptRegistry,
  clearRegistry,
} from 'protomcp';

beforeEach(() => {
  clearWorkflowRegistry();
  clearRegistry();
  clearResourceRegistry();
  clearPromptRegistry();
});

describe('researchLoop', () => {
  it('registers a workflow with the given name', () => {
    researchLoop({
      name: 'test',
      hooks: { onRun: () => 'result' },
    });

    const workflows = getRegisteredWorkflows();
    expect(workflows).toHaveLength(1);
    expect(workflows[0].name).toBe('test');
  });

  it('creates 5 workflow steps: propose, setup_and_run, conclude, promote, discard', () => {
    researchLoop({
      name: 'test',
      hooks: { onRun: () => 'result' },
    });

    const workflows = getRegisteredWorkflows();
    const stepNames = workflows[0].steps.map((s: any) => s.name);
    expect(stepNames).toEqual([
      'propose',
      'setup_and_run',
      'conclude',
      'promote',
      'discard',
    ]);
  });

  it('propose step is initial', () => {
    researchLoop({
      name: 'test',
      hooks: { onRun: () => 'result' },
    });

    const workflows = getRegisteredWorkflows();
    const propose = workflows[0].steps.find((s: any) => s.name === 'propose');
    expect(propose!.initial).toBe(true);
  });

  it('setup_and_run step has noCancel', () => {
    researchLoop({
      name: 'test',
      hooks: { onRun: () => 'result' },
    });

    const workflows = getRegisteredWorkflows();
    const run = workflows[0].steps.find((s: any) => s.name === 'setup_and_run');
    expect(run!.noCancel).toBe(true);
  });

  it('promote and discard are terminal', () => {
    researchLoop({
      name: 'test',
      hooks: { onRun: () => 'result' },
    });

    const workflows = getRegisteredWorkflows();
    const promote = workflows[0].steps.find((s: any) => s.name === 'promote');
    const discard = workflows[0].steps.find((s: any) => s.name === 'discard');
    expect(promote!.terminal).toBe(true);
    expect(discard!.terminal).toBe(true);
  });

  it('registers plugin resources', () => {
    researchLoop({
      name: 'test',
      hooks: { onRun: () => 'result' },
    });

    const resources = getRegisteredResources();
    const uris = resources.map((r: any) => r.uri);
    expect(uris).toContain('experiment://current');
    expect(uris).toContain('experiment://history');
  });

  it('registers baseline resource when getBaseline provided', () => {
    researchLoop({
      name: 'test',
      hooks: {
        onRun: () => 'result',
        getBaseline: () => ({ score: 0.8 }),
      },
    });

    const resources = getRegisteredResources();
    const uris = resources.map((r: any) => r.uri);
    expect(uris).toContain('experiment://baseline');
  });

  it('registers plugin prompts by default', () => {
    researchLoop({
      name: 'test',
      hooks: { onRun: () => 'result' },
    });

    const prompts = getRegisteredPrompts();
    const names = prompts.map((p: any) => p.name);
    expect(names).toContain('experiment://how-to-hypothesize');
    expect(names).toContain('experiment://how-to-conclude');
  });

  it('accepts domain-extended schemas', () => {
    expect(() =>
      researchLoop({
        name: 'test',
        proposeSchema: z.object({ phase: z.string().optional() }),
        runSchema: z.object({ overlay: z.record(z.any()) }),
        concludeSchema: z.object({ next_steps: z.array(z.string()).optional() }),
        hooks: { onRun: () => 'result' },
      })
    ).not.toThrow();
  });

  it('rejects schema collision with plugin fields', () => {
    expect(() =>
      researchLoop({
        name: 'test',
        proposeSchema: z.object({ hypothesis: z.string() }),
        hooks: { onRun: () => 'result' },
      })
    ).toThrow(/hypothesis/);
  });

  it('passes allowDuring to workflow', () => {
    researchLoop({
      name: 'test',
      hooks: { onRun: () => 'result' },
      allowDuring: ['pipeline.*', 'data.*'],
    });

    const workflows = getRegisteredWorkflows();
    expect(workflows[0].allowDuring).toEqual(['pipeline.*', 'data.*']);
  });

  it('passes blockDuring to workflow', () => {
    researchLoop({
      name: 'test',
      hooks: { onRun: () => 'result' },
      blockDuring: ['dangerous.*'],
    });

    const workflows = getRegisteredWorkflows();
    expect(workflows[0].blockDuring).toEqual(['dangerous.*']);
  });

  it('registers domain resources', () => {
    researchLoop({
      name: 'test',
      hooks: { onRun: () => 'result' },
      resources: [{
        uri: 'test://config',
        name: 'Test Config',
        description: 'Domain resource',
        handler: () => '{}',
      }],
    });

    const resources = getRegisteredResources();
    const uris = resources.map((r: any) => r.uri);
    expect(uris).toContain('test://config');
  });

  it('overrides prompts when provided', () => {
    researchLoop({
      name: 'test',
      hooks: { onRun: () => 'result' },
      prompts: [],
    });

    const prompts = getRegisteredPrompts();
    expect(prompts).toHaveLength(0);
  });
});
