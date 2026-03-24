import { z } from 'zod';
import type { ToolContext } from 'protomcp';

// --- Constants ---

export const VERDICTS = ['improved', 'degraded', 'inconclusive', 'mixed'] as const;
export const STATUSES = ['proposed', 'running', 'completed', 'cancelled'] as const;
export const PLUGIN_OWNED_FIELDS = ['hypothesis', 'description', 'conclusion', 'verdict', 'parent'] as const;

// --- Value types ---

export type Verdict = (typeof VERDICTS)[number];
export type ExperimentStatus = (typeof STATUSES)[number];

// --- Experiment state (plugin-managed, in-memory) ---

export interface ExperimentState {
  id: string;
  hypothesis: string;
  description?: string;
  parent?: string;
  status: ExperimentStatus;
  verdict?: Verdict;
  proposeArgs?: Record<string, unknown>;
  runResult?: unknown;
  evalResult?: unknown;
}

export interface ExperimentSummary {
  id: string;
  hypothesis: string;
  parent?: string;
  verdict?: Verdict;           // undefined for cancelled experiments
  conclusion: string;
  evalResult?: unknown;
  runResult?: unknown;
  timestamp: string;
}

// --- Context passed to every hook ---

export interface ExperimentContext {
  experiment: ExperimentState;
  history: ExperimentSummary[];
  baseline: unknown;
  mcp?: ToolContext;            // undefined during onCancel (no ToolContext available)
}

// --- Hook signatures ---
// All hooks are synchronous. protomcp workflow step handlers are sync.

export interface ResearchLoopHooks {
  onRun: (args: Record<string, unknown>, ctx: ExperimentContext) => unknown;
  detectChange?: (ctx: ExperimentContext) => boolean;
  onPropose?: (args: Record<string, unknown>, ctx: ExperimentContext) => void;
  onEvaluate?: (runResult: unknown, ctx: ExperimentContext) => unknown;
  onCompare?: (baseline: unknown, experiment: ExperimentSummary, ctx: ExperimentContext) => unknown;
  onConclude?: (experiment: ExperimentSummary, ctx: ExperimentContext) => void;
  onLog?: (experiment: ExperimentSummary, ctx: ExperimentContext) => void;
  getBaseline?: (parentId?: string) => unknown;
}

// --- Top-level config ---

export interface ResearchLoopOptions {
  name: string;
  description?: string;

  proposeSchema?: z.ZodObject<any>;
  runSchema?: z.ZodObject<any>;
  concludeSchema?: z.ZodObject<any>;
  baselineSchema?: z.ZodObject<any>;

  hooks: ResearchLoopHooks;

  allowDuring?: string[];
  blockDuring?: string[];

  resources?: any[];   // protomcp ResourceDef[]
  prompts?: any[];     // protomcp PromptDef[]

  maxHistory?: number;
  startCounter?: number;

  baseline?: unknown;
  getBaseline?: (parentId?: string) => unknown;
}
