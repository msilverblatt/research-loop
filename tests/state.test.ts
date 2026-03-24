import { describe, it, expect, beforeEach } from 'vitest';
import { ExperimentStateManager } from '../src/state.js';

describe('ExperimentStateManager', () => {
  let state: ExperimentStateManager;

  beforeEach(() => {
    state = new ExperimentStateManager({ maxHistory: 3 });
  });

  describe('create', () => {
    it('creates an experiment with proposed status', () => {
      state.create('test hypothesis');
      const current = state.current();
      expect(current).not.toBeNull();
      expect(current!.hypothesis).toBe('test hypothesis');
      expect(current!.status).toBe('proposed');
      expect(current!.id).toMatch(/^exp-/);
    });

    it('assigns incrementing ids', () => {
      state.create('first');
      const id1 = state.current()!.id;
      state.transition('running');
      state.conclude('improved', 'done');
      state.finalize();
      state.create('second');
      const id2 = state.current()!.id;
      expect(id1).not.toBe(id2);
    });
  });

  describe('transition', () => {
    it('transitions from proposed to running', () => {
      state.create('h');
      state.transition('running');
      expect(state.current()!.status).toBe('running');
    });

    it('stores run result', () => {
      state.create('h');
      state.transition('running');
      state.setRunResult({ metrics: { auc: 0.85 } });
      expect(state.current()!.runResult).toEqual({ metrics: { auc: 0.85 } });
    });
  });

  describe('conclude', () => {
    it('marks experiment as completed with verdict', () => {
      state.create('h');
      state.transition('running');
      state.conclude('improved', 'it worked');
      expect(state.current()!.status).toBe('completed');
      expect(state.current()!.verdict).toBe('improved');
    });
  });

  describe('cancel', () => {
    it('marks experiment as cancelled', () => {
      state.create('h');
      state.cancel();
      expect(state.current()!.status).toBe('cancelled');
    });
  });

  describe('finalize', () => {
    it('moves completed experiment to history', () => {
      state.create('h');
      state.transition('running');
      state.conclude('improved', 'done');
      state.finalize();
      expect(state.current()).toBeNull();
      expect(state.history()).toHaveLength(1);
      expect(state.history()[0].verdict).toBe('improved');
    });

    it('respects maxHistory', () => {
      for (let i = 0; i < 5; i++) {
        state.create(`hypothesis ${i}`);
        state.transition('running');
        state.conclude('keep', `conclusion ${i}`);
        state.finalize();
      }
      expect(state.history()).toHaveLength(3);
      expect(state.history()[0].hypothesis).toBe('hypothesis 4');
    });

    it('moves cancelled experiment to history', () => {
      state.create('h');
      state.cancel();
      state.finalize();
      expect(state.current()).toBeNull();
      expect(state.history()).toHaveLength(1);
    });

    it('stores lastFinalized', () => {
      state.create('h');
      state.transition('running');
      state.conclude('improved', 'done');
      const summary = state.finalize();
      expect(state.lastFinalized()).toBe(summary);
    });

    it('cancelled experiments have undefined verdict', () => {
      state.create('h');
      state.cancel();
      state.finalize();
      expect(state.history()[0].verdict).toBeUndefined();
    });
  });

  describe('baseline', () => {
    it('stores static baseline', () => {
      state.setBaseline({ score: 0.8 });
      expect(state.baseline()).toEqual({ score: 0.8 });
    });

    it('resets history when baseline changes', () => {
      state.setBaseline({ score: 0.8 });

      state.create('h');
      state.transition('running');
      state.conclude('improved', 'done');
      state.finalize();
      expect(state.history()).toHaveLength(1);

      state.setBaseline({ score: 0.9 });
      expect(state.history()).toHaveLength(0);
    });
  });

  describe('parent', () => {
    it('stores parent in created experiment', () => {
      state.create('h', undefined, 'exp-0');
      expect(state.current()!.parent).toBe('exp-0');
    });

    it('parent is undefined when not provided', () => {
      state.create('h');
      expect(state.current()!.parent).toBeUndefined();
    });

    it('parent round-trips through create → finalize → summary', () => {
      state.create('h', undefined, 'exp-42');
      state.transition('running');
      state.conclude('improved', 'done');
      const summary = state.finalize()!;
      expect(summary.parent).toBe('exp-42');
    });
  });

  describe('default maxHistory', () => {
    it('defaults to 50', () => {
      const defaultState = new ExperimentStateManager();
      expect(defaultState.maxHistory).toBe(50);
    });
  });
});
