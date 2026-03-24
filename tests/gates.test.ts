import { describe, it, expect, beforeEach } from 'vitest';
import { checkPreviousConcluded, checkChangeDetected } from '../src/gates.js';
import { ExperimentStateManager } from '../src/state.js';
import type { ExperimentContext } from '../src/types.js';

describe('checkPreviousConcluded', () => {
  let state: ExperimentStateManager;

  beforeEach(() => {
    state = new ExperimentStateManager();
  });

  it('passes when no previous experiment exists', () => {
    expect(() => checkPreviousConcluded(state)).not.toThrow();
  });

  it('passes when previous experiment was finalized', () => {
    state.create('first');
    state.transition('running');
    state.conclude('improved', 'done');
    state.finalize();
    expect(() => checkPreviousConcluded(state)).not.toThrow();
  });

  it('fails when previous experiment is still active', () => {
    state.create('first');
    state.transition('running');
    expect(() => checkPreviousConcluded(state)).toThrow(/previous experiment/i);
  });
});

describe('checkChangeDetected', () => {
  it('passes when detectChange hook returns true', () => {
    const hook = () => true;
    expect(() => checkChangeDetected(hook, {} as ExperimentContext)).not.toThrow();
  });

  it('fails when detectChange hook returns false', () => {
    const hook = () => false;
    expect(() => checkChangeDetected(hook, {} as ExperimentContext)).toThrow(
      /no change detected/i
    );
  });

  it('passes when no hook provided (default: trust agent)', () => {
    expect(() => checkChangeDetected(undefined, {} as ExperimentContext)).not.toThrow();
  });
});
