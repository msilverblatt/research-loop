import type { ExperimentState, ExperimentSummary, Verdict } from './types.js';

interface StateManagerOptions {
  maxHistory?: number;
  startCounter?: number;
}

export class ExperimentStateManager {
  readonly maxHistory: number;

  private _current: ExperimentState | null = null;
  private _history: ExperimentSummary[] = [];
  private _baseline: unknown = undefined;
  private _counter: number;
  private _conclusion: string | null = null;
  private _lastFinalized: ExperimentSummary | null = null;

  constructor(options: StateManagerOptions = {}) {
    this.maxHistory = options.maxHistory ?? 50;
    this._counter = options.startCounter ?? 0;
  }

  create(hypothesis: string, proposeArgs?: Record<string, unknown>, parent?: string): ExperimentState {
    this._counter++;
    this._current = {
      id: `exp-${this._counter}`,
      hypothesis,
      status: 'proposed',
      proposeArgs,
      parent,
    };
    return this._current;
  }

  current(): ExperimentState | null {
    return this._current;
  }

  transition(status: 'running' | 'completed' | 'cancelled'): void {
    if (!this._current) throw new Error('No active experiment');
    this._current.status = status;
  }

  setRunResult(result: unknown): void {
    if (!this._current) throw new Error('No active experiment');
    this._current.runResult = result;
  }

  setEvalResult(result: unknown): void {
    if (!this._current) throw new Error('No active experiment');
    this._current.evalResult = result;
  }

  conclude(verdict: Verdict, conclusion: string): void {
    if (!this._current) throw new Error('No active experiment');
    this._current.status = 'completed';
    this._current.verdict = verdict;
    this._conclusion = conclusion;
  }

  cancel(): void {
    if (!this._current) throw new Error('No active experiment');
    this._current.status = 'cancelled';
  }

  finalize(): ExperimentSummary | null {
    if (!this._current) return null;

    const summary: ExperimentSummary = {
      id: this._current.id,
      hypothesis: this._current.hypothesis,
      parent: this._current.parent,
      verdict: this._current.verdict,       // undefined for cancelled experiments
      conclusion: this._conclusion ?? '',
      evalResult: this._current.evalResult,
      runResult: this._current.runResult,
      timestamp: new Date().toISOString(),
    };

    this._history.unshift(summary);
    if (this._history.length > this.maxHistory) {
      this._history = this._history.slice(0, this.maxHistory);
    }

    this._current = null;
    this._conclusion = null;
    this._lastFinalized = summary;
    return summary;
  }

  lastFinalized(): ExperimentSummary | null {
    return this._lastFinalized;
  }

  history(): ExperimentSummary[] {
    return this._history;
  }

  baseline(): unknown {
    return this._baseline;
  }

  setBaseline(baseline: unknown): void {
    const changed = this._baseline !== undefined && this._baseline !== baseline;
    this._baseline = baseline;
    if (changed) {
      this._history = [];
    }
  }
}
