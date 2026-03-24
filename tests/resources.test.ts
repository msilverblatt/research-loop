import { describe, it, expect, beforeEach } from 'vitest';
import { buildPluginResources } from '../src/resources.js';
import { ExperimentStateManager } from '../src/state.js';

describe('buildPluginResources', () => {
  let state: ExperimentStateManager;

  beforeEach(() => {
    state = new ExperimentStateManager();
  });

  it('always includes current and history resources', () => {
    const resources = buildPluginResources(state, {});
    const uris = resources.map((r) => r.uri);
    expect(uris).toContain('experiment://current');
    expect(uris).toContain('experiment://history');
  });

  it('includes baseline resource when getBaseline is provided', () => {
    const resources = buildPluginResources(state, {
      getBaseline: () => ({ score: 0.8 }),
    });
    const uris = resources.map((r) => r.uri);
    expect(uris).toContain('experiment://baseline');
  });

  it('excludes baseline resource when getBaseline is not provided', () => {
    const resources = buildPluginResources(state, {});
    const uris = resources.map((r) => r.uri);
    expect(uris).not.toContain('experiment://baseline');
  });

  it('includes comparison resource when onCompare is provided', () => {
    const resources = buildPluginResources(state, {
      onCompare: () => ({ delta: 0.05 }),
    });
    const uris = resources.map((r) => r.uri);
    expect(uris).toContain('experiment://comparison');
  });

  it('excludes comparison resource when onCompare is not provided', () => {
    const resources = buildPluginResources(state, {});
    const uris = resources.map((r) => r.uri);
    expect(uris).not.toContain('experiment://comparison');
  });

  it('current resource returns experiment state as JSON', () => {
    state.create('test hypothesis');
    const resources = buildPluginResources(state, {});
    const current = resources.find((r) => r.uri === 'experiment://current')!;
    const result = current.handler('experiment://current');
    const parsed = JSON.parse(typeof result === 'string' ? result : (result as any).text!);
    expect(parsed.hypothesis).toBe('test hypothesis');
    expect(parsed.status).toBe('proposed');
  });

  it('current resource returns null when no active experiment', () => {
    const resources = buildPluginResources(state, {});
    const current = resources.find((r) => r.uri === 'experiment://current')!;
    const result = current.handler('experiment://current');
    const parsed = JSON.parse(typeof result === 'string' ? result : (result as any).text!);
    expect(parsed).toBeNull();
  });

  it('history resource returns experiment summaries', () => {
    state.create('h1');
    state.transition('running');
    state.conclude('improved', 'done');
    state.finalize();
    const resources = buildPluginResources(state, {});
    const history = resources.find((r) => r.uri === 'experiment://history')!;
    const result = history.handler('experiment://history');
    const parsed = JSON.parse(typeof result === 'string' ? result : (result as any).text!);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].hypothesis).toBe('h1');
  });

  it('comparison resource calls onCompare hook', () => {
    state.create('h1');
    state.transition('running');
    state.setRunResult({ auc: 0.85 });
    state.setBaseline({ auc: 0.80 });

    const onCompare = (baseline: unknown, experiment: unknown) => ({
      baseline,
      experiment,
      delta: 0.05,
    });

    const resources = buildPluginResources(state, { onCompare });
    const comparison = resources.find((r) => r.uri === 'experiment://comparison')!;
    const result = comparison.handler('experiment://comparison');
    const parsed = JSON.parse(typeof result === 'string' ? result : (result as any).text!);
    expect(parsed.delta).toBe(0.05);
  });
});
