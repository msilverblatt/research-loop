import { describe, it, expect } from 'vitest';
import type {
  ResearchLoopOptions,
  ExperimentContext,
  ExperimentSummary,
  ExperimentState,
  Verdict,
  ExperimentStatus,
} from '../src/types.js';
import { VERDICTS, STATUSES, PLUGIN_OWNED_FIELDS } from '../src/types.js';

describe('type constants', () => {
  it('defines all verdict values', () => {
    expect(VERDICTS).toEqual(['improved', 'degraded', 'inconclusive', 'mixed']);
  });

  it('defines all status values', () => {
    expect(STATUSES).toEqual(['proposed', 'running', 'completed', 'cancelled']);
  });

  it('defines plugin-owned field names for collision detection', () => {
    expect(PLUGIN_OWNED_FIELDS).toEqual(['hypothesis', 'description', 'conclusion', 'verdict', 'parent']);
  });
});
