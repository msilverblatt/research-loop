# research-loop Implementation Plan

> **For agentic workers:** REQUIRED: Use superpowers:subagent-driven-development (if subagents available) or superpowers:executing-plans to implement this plan. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a protomcp plugin that provides domain-agnostic experiment discipline via a single `researchLoop()` function.

**Architecture:** `researchLoop()` composes protomcp's `workflow()`, `resource()`, and `prompt()` primitives into a pre-wired experiment lifecycle. It merges domain-provided Zod schemas with plugin-owned discipline fields, manages in-memory experiment state between workflow steps, and enforces discipline gates (hypothesis required, conclusion required, change required). The domain provides hooks; the plugin provides structure.

**Tech Stack:** TypeScript, protomcp SDK (Zod, vitest), published as an npm package that depends on `protomcp`.

**Spec:** `docs/superpowers/specs/2026-03-15-research-loop-design.md`

---

## File Structure

```
src/
  index.ts          — Public API: exports researchLoop(), types, StepResult re-export
  types.ts          — All interfaces: ResearchLoopOptions, ExperimentContext, ExperimentSummary, hook signatures
  schema.ts         — Schema merging: combine plugin discipline fields with domain Zod schemas, conflict detection
  state.ts          — In-memory experiment state: current experiment, history ring buffer, baseline tracking
  gates.ts          — Discipline gate checks: previous concluded, change detected
  resources.ts      — Plugin resource factories: experiment://current, history, baseline, comparison
  prompts.ts        — Plugin prompt factories: how-to-hypothesize, how-to-conclude
  loop.ts           — Main researchLoop() function: wires workflow + resources + prompts + state + gates

tests/
  types.test.ts     — Type validation (verdict enum, status transitions)
  schema.test.ts    — Schema merging, collision detection, empty schema handling
  state.test.ts     — State lifecycle: create, transition, history ring buffer, baseline reset
  gates.test.ts     — Discipline gates: previous concluded, change detected
  resources.test.ts — Resource handlers return correct data from state
  prompts.test.ts   — Prompt handlers return expected messages
  loop.test.ts      — Integration: full workflow registration, step execution, hook dispatch
```

**Design notes:**
- Each file has one responsibility and is small enough to hold in context
- `loop.ts` is the composition root — it imports everything else and wires it together
- `state.ts` is the only mutable module — all other modules are pure functions/factories
- Tests mirror source files 1:1

---

## Chunk 1: Scaffolding + Types + Schema Merging

### Task 1: Project Scaffolding

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `src/index.ts`

- [ ] **Step 1: Create package.json**

```json
{
  "name": "research-loop",
  "version": "0.1.0",
  "type": "module",
  "main": "dist/index.js",
  "types": "dist/index.d.ts",
  "scripts": {
    "build": "tsc",
    "test": "vitest run",
    "test:watch": "vitest"
  },
  "dependencies": {
    "protomcp": "file:../protomcp/sdk/typescript",
    "zod": "^3.22.0"
  },
  "devDependencies": {
    "@types/node": "^20.0.0",
    "typescript": "^5.3.0",
    "vitest": "^1.0.0",
    "zod-to-json-schema": "^3.22.0"
  }
}
```

Note: `protomcp` is linked locally via `file:` reference. This will change to a registry reference when protomcp is published.

- [ ] **Step 2: Create tsconfig.json**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "declaration": true,
    "outDir": "dist",
    "rootDir": "src",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true
  },
  "include": ["src"]
}
```

- [ ] **Step 3: Create stub src/index.ts**

```typescript
// research-loop: agentic experimentation protocol
// Plugin for protomcp that provides domain-agnostic experiment discipline.

export {};
```

- [ ] **Step 4: Install dependencies**

Run: `npm install`
Expected: `node_modules/` created, `package-lock.json` generated

- [ ] **Step 5: Verify build**

Run: `npx tsc --noEmit`
Expected: No errors

- [ ] **Step 6: Commit**

```bash
git add package.json tsconfig.json src/index.ts package-lock.json
git commit -m "chore: scaffold research-loop package"
```

---

### Task 2: Type Definitions

**Files:**
- Create: `src/types.ts`
- Create: `tests/types.test.ts`

- [ ] **Step 1: Write type validation tests**

```typescript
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
    expect(VERDICTS).toEqual(['keep', 'discard', 'inconclusive']);
  });

  it('defines all status values', () => {
    expect(STATUSES).toEqual(['proposed', 'running', 'completed', 'cancelled']);
  });

  it('defines plugin-owned field names for collision detection', () => {
    expect(PLUGIN_OWNED_FIELDS).toEqual(['hypothesis', 'description', 'conclusion', 'verdict']);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/types.test.ts`
Expected: FAIL — cannot resolve `../src/types.js`

- [ ] **Step 3: Implement types**

```typescript
import { z } from 'zod';
import type { ToolContext } from 'protomcp';

// --- Constants ---

export const VERDICTS = ['keep', 'discard', 'inconclusive'] as const;
export const STATUSES = ['proposed', 'running', 'completed', 'cancelled'] as const;
export const PLUGIN_OWNED_FIELDS = ['hypothesis', 'description', 'conclusion', 'verdict'] as const;

// --- Value types ---

export type Verdict = (typeof VERDICTS)[number];
export type ExperimentStatus = (typeof STATUSES)[number];

// --- Experiment state (plugin-managed, in-memory) ---

export interface ExperimentState {
  id: string;
  hypothesis: string;
  description?: string;
  status: ExperimentStatus;
  verdict?: Verdict;
  proposeArgs?: Record<string, unknown>;
  runResult?: unknown;
  evalResult?: unknown;
}

export interface ExperimentSummary {
  id: string;
  hypothesis: string;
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
  onPromote?: (experiment: ExperimentSummary, ctx: ExperimentContext) => void;
  onDiscard?: (experiment: ExperimentSummary, ctx: ExperimentContext) => void;
  onLog?: (experiment: ExperimentSummary, ctx: ExperimentContext) => void;
  getBaseline?: () => unknown;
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

  baseline?: unknown;
  getBaseline?: () => unknown;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/types.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/types.ts tests/types.test.ts
git commit -m "feat: add type definitions for research-loop"
```

---

### Task 3: Schema Merging

**Files:**
- Create: `src/schema.ts`
- Create: `tests/schema.test.ts`

- [ ] **Step 1: Write schema tests**

```typescript
import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { mergeProposeSchema, mergeRunSchema, mergeConcludeSchema } from '../src/schema.js';

describe('mergeProposeSchema', () => {
  it('returns plugin-only schema when no domain schema provided', () => {
    const schema = mergeProposeSchema();
    const parsed = schema.parse({ hypothesis: 'test hypothesis' });
    expect(parsed.hypothesis).toBe('test hypothesis');
  });

  it('merges domain fields with plugin fields', () => {
    const domainSchema = z.object({
      phase: z.enum(['eda', 'tuning']).optional(),
      parent_id: z.string().optional(),
    });
    const schema = mergeProposeSchema(domainSchema);
    const parsed = schema.parse({
      hypothesis: 'test',
      phase: 'eda',
    });
    expect(parsed.hypothesis).toBe('test');
    expect(parsed.phase).toBe('eda');
  });

  it('rejects missing hypothesis', () => {
    const schema = mergeProposeSchema();
    expect(() => schema.parse({})).toThrow();
  });

  it('throws on collision with plugin-owned field', () => {
    const domainSchema = z.object({
      hypothesis: z.string(), // collides!
    });
    expect(() => mergeProposeSchema(domainSchema)).toThrow(/hypothesis/);
  });
});

describe('mergeRunSchema', () => {
  it('returns empty object schema when no domain schema provided', () => {
    const schema = mergeRunSchema();
    const parsed = schema.parse({});
    expect(parsed).toEqual({});
  });

  it('uses domain schema directly', () => {
    const domainSchema = z.object({
      overlay: z.record(z.any()),
    });
    const schema = mergeRunSchema(domainSchema);
    const parsed = schema.parse({ overlay: { foo: 1 } });
    expect(parsed.overlay).toEqual({ foo: 1 });
  });
});

describe('mergeConcludeSchema', () => {
  it('returns plugin-only schema when no domain schema provided', () => {
    const schema = mergeConcludeSchema();
    const parsed = schema.parse({
      conclusion: 'it worked',
      verdict: 'keep',
    });
    expect(parsed.conclusion).toBe('it worked');
    expect(parsed.verdict).toBe('keep');
  });

  it('merges domain fields', () => {
    const domainSchema = z.object({
      next_steps: z.array(z.string()).optional(),
    });
    const schema = mergeConcludeSchema(domainSchema);
    const parsed = schema.parse({
      conclusion: 'it worked',
      verdict: 'keep',
      next_steps: ['try more'],
    });
    expect(parsed.next_steps).toEqual(['try more']);
  });

  it('rejects invalid verdict', () => {
    const schema = mergeConcludeSchema();
    expect(() =>
      schema.parse({ conclusion: 'x', verdict: 'maybe' })
    ).toThrow();
  });

  it('throws on collision with conclusion field', () => {
    const domainSchema = z.object({
      conclusion: z.string(),
    });
    expect(() => mergeConcludeSchema(domainSchema)).toThrow(/conclusion/);
  });

  it('throws on collision with verdict field', () => {
    const domainSchema = z.object({
      verdict: z.string(),
    });
    expect(() => mergeConcludeSchema(domainSchema)).toThrow(/verdict/);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/schema.test.ts`
Expected: FAIL — cannot resolve `../src/schema.js`

- [ ] **Step 3: Implement schema merging**

```typescript
import { z } from 'zod';
import { PLUGIN_OWNED_FIELDS, VERDICTS } from './types.js';

function checkCollisions(domainSchema: z.ZodObject<any>): void {
  const domainKeys = Object.keys(domainSchema.shape);
  for (const field of PLUGIN_OWNED_FIELDS) {
    if (domainKeys.includes(field)) {
      throw new Error(
        `Domain schema defines "${field}" which collides with a plugin-owned field. ` +
        `Plugin-owned fields (${PLUGIN_OWNED_FIELDS.join(', ')}) cannot be overridden.`
      );
    }
  }
}

export function mergeProposeSchema(
  domainSchema?: z.ZodObject<any>,
): z.ZodObject<any> {
  const pluginFields = z.object({
    hypothesis: z.string().min(1, 'Hypothesis is required'),
    description: z.string().optional(),
  });

  if (!domainSchema) return pluginFields;

  checkCollisions(domainSchema);
  return pluginFields.merge(domainSchema);
}

export function mergeRunSchema(
  domainSchema?: z.ZodObject<any>,
): z.ZodObject<any> {
  if (!domainSchema) return z.object({});
  return domainSchema;
}

export function mergeConcludeSchema(
  domainSchema?: z.ZodObject<any>,
): z.ZodObject<any> {
  const pluginFields = z.object({
    conclusion: z.string().min(1, 'Conclusion is required'),
    verdict: z.enum(VERDICTS),
  });

  if (!domainSchema) return pluginFields;

  checkCollisions(domainSchema);
  return pluginFields.merge(domainSchema);
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/schema.test.ts`
Expected: PASS (all 9 tests)

- [ ] **Step 5: Commit**

```bash
git add src/schema.ts tests/schema.test.ts
git commit -m "feat: add schema merging with collision detection"
```

---

## Chunk 2: State Management + Discipline Gates

### Task 4: Experiment State Manager

**Files:**
- Create: `src/state.ts`
- Create: `tests/state.test.ts`

- [ ] **Step 1: Write state management tests**

```typescript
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
      state.conclude('keep', 'done');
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
      state.conclude('keep', 'it worked');
      expect(state.current()!.status).toBe('completed');
      expect(state.current()!.verdict).toBe('keep');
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
      state.conclude('keep', 'done');
      state.finalize();
      expect(state.current()).toBeNull();
      expect(state.history()).toHaveLength(1);
      expect(state.history()[0].verdict).toBe('keep');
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
  });

  describe('baseline', () => {
    it('stores static baseline', () => {
      state.setBaseline({ score: 0.8 });
      expect(state.baseline()).toEqual({ score: 0.8 });
    });

    it('resets history when baseline changes', () => {
      state.create('h');
      state.transition('running');
      state.conclude('keep', 'done');
      state.finalize();
      expect(state.history()).toHaveLength(1);

      state.setBaseline({ score: 0.9 });
      expect(state.history()).toHaveLength(0);
    });
  });

  describe('default maxHistory', () => {
    it('defaults to 50', () => {
      const defaultState = new ExperimentStateManager();
      expect(defaultState.maxHistory).toBe(50);
    });
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/state.test.ts`
Expected: FAIL — cannot resolve `../src/state.js`

- [ ] **Step 3: Implement state manager**

```typescript
import type { ExperimentState, ExperimentSummary, Verdict } from './types.js';

interface StateManagerOptions {
  maxHistory?: number;
}

export class ExperimentStateManager {
  readonly maxHistory: number;

  private _current: ExperimentState | null = null;
  private _history: ExperimentSummary[] = [];
  private _baseline: unknown = undefined;
  private _counter = 0;
  private _conclusion: string | null = null;
  private _lastFinalized: ExperimentSummary | null = null;

  constructor(options: StateManagerOptions = {}) {
    this.maxHistory = options.maxHistory ?? 50;
  }

  create(hypothesis: string, proposeArgs?: Record<string, unknown>): ExperimentState {
    this._counter++;
    this._current = {
      id: `exp-${this._counter}`,
      hypothesis,
      status: 'proposed',
      proposeArgs,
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
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/state.test.ts`
Expected: PASS (all 12 tests)

- [ ] **Step 5: Commit**

```bash
git add src/state.ts tests/state.test.ts
git commit -m "feat: add in-memory experiment state manager"
```

---

### Task 5: Discipline Gates

**Files:**
- Create: `src/gates.ts`
- Create: `tests/gates.test.ts`

- [ ] **Step 1: Write gate tests**

```typescript
import { describe, it, expect, beforeEach } from 'vitest';
import { checkPreviousConcluded, checkChangeDetected } from '../src/gates.js';
import { ExperimentStateManager } from '../src/state.js';
import type { ExperimentContext } from '../src/types.js';

function makeCtx(state: ExperimentStateManager): ExperimentContext {
  return {
    experiment: state.current()!,
    history: state.history(),
    baseline: state.baseline(),
    mcp: {} as any,
  };
}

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
    state.conclude('keep', 'done');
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
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/gates.test.ts`
Expected: FAIL — cannot resolve `../src/gates.js`

- [ ] **Step 3: Implement gates**

```typescript
import type { ExperimentContext } from './types.js';
import type { ExperimentStateManager } from './state.js';

export function checkPreviousConcluded(state: ExperimentStateManager): void {
  const current = state.current();
  if (current && current.status !== 'completed' && current.status !== 'cancelled') {
    throw new Error(
      `Previous experiment "${current.id}" has not been concluded (status: ${current.status}). ` +
      `Complete or cancel the current experiment before starting a new one.`
    );
  }
}

export function checkChangeDetected(
  hook: ((ctx: ExperimentContext) => boolean) | undefined,
  ctx: ExperimentContext,
): void {
  if (!hook) return; // default: trust the agent

  const changed = hook(ctx);
  if (!changed) {
    throw new Error(
      'No change detected from baseline. Something must be different before running an experiment. ' +
      'Make a modification and try again.'
    );
  }
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/gates.test.ts`
Expected: PASS (all 5 tests)

- [ ] **Step 5: Commit**

```bash
git add src/gates.ts tests/gates.test.ts
git commit -m "feat: add discipline gate enforcement"
```

---

## Chunk 3: Resources + Prompts

### Task 6: Plugin Resources

**Files:**
- Create: `src/resources.ts`
- Create: `tests/resources.test.ts`

- [ ] **Step 1: Write resource tests**

```typescript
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
    const parsed = JSON.parse(typeof result === 'string' ? result : result.text!);
    expect(parsed.hypothesis).toBe('test hypothesis');
    expect(parsed.status).toBe('proposed');
  });

  it('current resource returns null when no active experiment', () => {
    const resources = buildPluginResources(state, {});
    const current = resources.find((r) => r.uri === 'experiment://current')!;
    const result = current.handler('experiment://current');
    const parsed = JSON.parse(typeof result === 'string' ? result : result.text!);
    expect(parsed).toBeNull();
  });

  it('history resource returns experiment summaries', () => {
    state.create('h1');
    state.transition('running');
    state.conclude('keep', 'done');
    state.finalize();
    const resources = buildPluginResources(state, {});
    const history = resources.find((r) => r.uri === 'experiment://history')!;
    const result = history.handler('experiment://history');
    const parsed = JSON.parse(typeof result === 'string' ? result : result.text!);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].hypothesis).toBe('h1');
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/resources.test.ts`
Expected: FAIL — cannot resolve `../src/resources.js`

- [ ] **Step 3: Implement resources**

```typescript
import type { ExperimentStateManager } from './state.js';
import type { ResearchLoopHooks } from './types.js';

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
        // Build a summary of the current experiment for the comparison hook
        const experimentSummary = {
          id: current.id,
          hypothesis: current.hypothesis,
          verdict: current.verdict,
          conclusion: '',
          runResult: current.runResult,
          evalResult: current.evalResult,
          timestamp: new Date().toISOString(),
        };
        // Delegate to domain's onCompare hook (sync only — resource handlers are sync)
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
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/resources.test.ts`
Expected: PASS (all 8 tests)

- [ ] **Step 5: Commit**

```bash
git add src/resources.ts tests/resources.test.ts
git commit -m "feat: add plugin-managed experiment resources"
```

---

### Task 7: Plugin Prompts

**Files:**
- Create: `src/prompts.ts`
- Create: `tests/prompts.test.ts`

- [ ] **Step 1: Write prompt tests**

```typescript
import { describe, it, expect } from 'vitest';
import { buildPluginPrompts } from '../src/prompts.js';

describe('buildPluginPrompts', () => {
  it('returns two default prompts', () => {
    const prompts = buildPluginPrompts();
    expect(prompts).toHaveLength(2);
  });

  it('includes how-to-hypothesize prompt', () => {
    const prompts = buildPluginPrompts();
    const hyp = prompts.find((p) => p.name === 'experiment://how-to-hypothesize');
    expect(hyp).toBeDefined();
    expect(hyp!.description).toContain('hypothesis');
  });

  it('includes how-to-conclude prompt', () => {
    const prompts = buildPluginPrompts();
    const conc = prompts.find((p) => p.name === 'experiment://how-to-conclude');
    expect(conc).toBeDefined();
    expect(conc!.description).toContain('conclusion');
  });

  it('hypothesis prompt handler returns user message', () => {
    const prompts = buildPluginPrompts();
    const hyp = prompts.find((p) => p.name === 'experiment://how-to-hypothesize')!;
    const messages = hyp.handler({});
    const result = Array.isArray(messages) ? messages : [messages];
    expect(result[0].role).toBe('user');
    expect(result[0].content).toContain('hypothesis');
  });

  it('conclude prompt handler returns user message', () => {
    const prompts = buildPluginPrompts();
    const conc = prompts.find((p) => p.name === 'experiment://how-to-conclude')!;
    const messages = conc.handler({});
    const result = Array.isArray(messages) ? messages : [messages];
    expect(result[0].role).toBe('user');
    expect(result[0].content).toContain('verdict');
  });

  it('returns empty array when overridden with empty', () => {
    const prompts = buildPluginPrompts([]);
    expect(prompts).toHaveLength(0);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/prompts.test.ts`
Expected: FAIL — cannot resolve `../src/prompts.js`

- [ ] **Step 3: Implement prompts**

```typescript
interface PromptMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface PromptDef {
  name: string;
  description: string;
  arguments: { name: string; description?: string; required?: boolean }[];
  handler: (args: Record<string, string>) => PromptMessage | PromptMessage[];
}

const DEFAULT_PROMPTS: PromptDef[] = [
  {
    name: 'experiment://how-to-hypothesize',
    description: 'Guidance on writing a good experiment hypothesis.',
    arguments: [],
    handler: () => ({
      role: 'user' as const,
      content: [
        'Write a clear hypothesis before running the experiment.',
        'A good hypothesis states:',
        '1. What you expect to happen (the predicted outcome)',
        '2. Why you expect it (the reasoning or mechanism)',
        '3. How you will know (the metric or observable that confirms/denies it)',
        '',
        'Example: "Increasing the learning rate from 0.01 to 0.04 will reduce val_bpb by ~0.005 ',
        'because the current rate undershoots the loss basin based on the gradient magnitude trend."',
      ].join('\n'),
    }),
  },
  {
    name: 'experiment://how-to-conclude',
    description: 'Guidance on writing a useful experiment conclusion.',
    arguments: [],
    handler: () => ({
      role: 'user' as const,
      content: [
        'Write a conclusion that captures what you learned, not just what happened.',
        '',
        'Include:',
        '1. A verdict: keep (improvement), discard (no improvement), or inconclusive (need more data)',
        '2. What the numbers showed (reference the comparison resource if available)',
        '3. What you learned that was not obvious before the experiment',
        '4. What you would try next based on this result',
        '',
        'A failed experiment with a good conclusion is more valuable than a successful experiment ',
        'with no analysis. The verdict captures the outcome; the conclusion captures the insight.',
      ].join('\n'),
    }),
  },
];

export function buildPluginPrompts(overrides?: PromptDef[]): PromptDef[] {
  if (overrides !== undefined) return overrides;
  return DEFAULT_PROMPTS;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/prompts.test.ts`
Expected: PASS (all 6 tests)

- [ ] **Step 5: Commit**

```bash
git add src/prompts.ts tests/prompts.test.ts
git commit -m "feat: add plugin-provided experiment prompts"
```

---

## Chunk 4: Main Loop + Integration

### Task 8: The `researchLoop()` Function

**Files:**
- Create: `src/loop.ts`
- Modify: `src/index.ts`
- Create: `tests/loop.test.ts`

This is the composition root. It wires together state, schemas, gates, resources, and prompts into a protomcp workflow.

- [ ] **Step 1: Write integration tests**

```typescript
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { researchLoop } from '../src/loop.js';
import { z } from 'zod';
import {
  getRegisteredWorkflows,
  clearWorkflowRegistry,
  getRegisteredResources,
  clearResourceRegistry,
  getRegisteredPrompts,
  clearPromptRegistry,
  getRegisteredTools,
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

  it('propose step requires hypothesis', () => {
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
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/loop.test.ts`
Expected: FAIL — cannot resolve `../src/loop.js`

- [ ] **Step 3: Implement the researchLoop function**

Note: This implementation depends on the exact protomcp API. The `workflow()` function takes a `WorkflowOptions` object with a `steps` record where each key is a step name. Each step has `args` (Zod schema), `handler`, `initial`, `terminal`, `noCancel`, and `next`. Read `protomcp/sdk/typescript/src/workflow.ts` to verify the exact signatures before implementing.

```typescript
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
  const state = new ExperimentStateManager({ maxHistory });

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
            // Build a preview summary for the log hook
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
        handler: (args: any, ctx: ToolContext) => {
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
        handler: (args: any, ctx: ToolContext) => {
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

    onCancel: (currentStep, history) => {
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
    getBaseline: getBaseline,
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
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/loop.test.ts`
Expected: PASS (all 10 tests)

Note: Some tests may need adjustment based on the exact protomcp API for retrieving registered workflows/resources/prompts. The test imports (`getRegisteredWorkflows`, `clearWorkflowRegistry`, etc.) assume these are exported from protomcp. Verify against protomcp's `index.ts` exports and adjust import names if needed.

- [ ] **Step 5: Commit**

```bash
git add src/loop.ts tests/loop.test.ts
git commit -m "feat: implement researchLoop() composition function"
```

---

### Task 9: Public Exports

**Files:**
- Modify: `src/index.ts`

- [ ] **Step 1: Update index.ts with all public exports**

```typescript
// research-loop: agentic experimentation protocol
// Plugin for protomcp that provides domain-agnostic experiment discipline.

export { researchLoop } from './loop.js';

export type {
  ResearchLoopOptions,
  ResearchLoopHooks,
  ExperimentContext,
  ExperimentSummary,
  ExperimentState,
  Verdict,
  ExperimentStatus,
} from './types.js';

export { VERDICTS, STATUSES } from './types.js';

// Re-export StepResult from protomcp for convenience
export { StepResult } from 'protomcp';
```

- [ ] **Step 2: Verify build compiles**

Run: `npx tsc --noEmit`
Expected: No errors

- [ ] **Step 3: Run full test suite**

Run: `npx vitest run`
Expected: All tests pass

- [ ] **Step 4: Commit**

```bash
git add src/index.ts
git commit -m "feat: add public API exports"
```

---

### Task 10: Verify End-to-End

This is a sanity check — no new code, just verification.

- [ ] **Step 1: Run full test suite**

Run: `npx vitest run --reporter=verbose`
Expected: All tests pass with clear test names

- [ ] **Step 2: Verify build output**

Run: `npx tsc`
Expected: `dist/` directory created with `.js` and `.d.ts` files

- [ ] **Step 3: Verify package exports**

Run: `node -e "import('file:///$(pwd)/dist/index.js').then(m => console.log(Object.keys(m)))"`
Expected: Lists exported names including `researchLoop`, `VERDICTS`, `STATUSES`

- [ ] **Step 4: Final commit**

```bash
git add dist/
git commit -m "chore: verify build output"
```
