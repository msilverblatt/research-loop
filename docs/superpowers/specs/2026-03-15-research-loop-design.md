# research-loop: Agentic Experimentation Protocol

A protomcp plugin that provides domain-agnostic experiment discipline for AI agents. Define three functions — run, evaluate, promote — and your agent gets autonomous disciplined experimentation with full audit trails.

## Context

Karpathy's autoresearch and harness-ml independently converged on the same core loop: hypothesis, test, evaluate, keep or discard, repeat. Autoresearch hardcodes it into a markdown file and a training script. Harness-ml formalizes it with required hypotheses, conclusions, phased workflows, and audit trails. The underlying pattern is identical and not specific to ML.

research-loop extracts that pattern into a reusable protomcp plugin. The plugin knows the scientific method. The domain knows the science.

## Architecture Layers

```
protomcp          — workflow/tool/resource/prompt primitives
research-loop     — experiment discipline pattern (plugin)
domain impl       — domain-specific runners, evaluators, loggers (e.g., harness-ml)
```

Each layer adds opinion without removing flexibility. Each layer is independently useful.

## The Workflow

A single protomcp workflow with 4 steps:

```
propose → setup_and_run → conclude → [promote | discard]
```

### propose (initial step)

The agent states what it expects to happen and why.

- **Required fields:** `hypothesis` (string)
- **Domain-extensible via:** `proposeSchema`
- **Discipline gate:** Previous experiment must be concluded (if one exists)
- **Domain hook:** `onPropose(args, ctx)` — optional, lets domain validate or enrich. Receives the full propose args (hypothesis + any domain-extended fields from `proposeSchema`)
- **Next steps:** `setup_and_run`

### setup_and_run (no_cancel)

The domain executes the experiment. Once started, the agent is committed to seeing the result.

- **Required fields:** None (domain defines via `runSchema`)
- **Discipline gate:** `detectChange(ctx)` hook must return true — something is different from baseline
- **Executes:** `onRun(args, ctx)` hook — domain does its thing
- **Returns:** Whatever the domain returns (opaque to plugin). The plugin stashes the run result internally and threads it to `onEvaluate` and `onCompare` during the `conclude` step, and to `ExperimentSummary.runResult` in history.
- **Next steps:** `conclude`

### conclude (required)

The agent reasons about the result and renders a verdict.

- **Required fields:** `conclusion` (string), `verdict` (enum: keep / discard / inconclusive)
- **Domain-extensible via:** `concludeSchema`
- **Domain hooks:**
  - `onEvaluate(runResult, ctx)` — optional structured evaluation
  - `onLog(experiment, ctx)` — optional persistence
- **Resources available:** `experiment://comparison` (if domain provides `onCompare`)
- **Next steps:** `promote` or `discard`

The verdict is agent-provided, not system-determined. An experiment that hurt the primary metric but revealed something important should be marked "inconclusive" or "keep" — only the agent has the context to make that call. This encodes the principle that a failed experiment is still a successful task.

### promote (terminal)

The experiment's changes become the new baseline.

- **Domain hook:** `onPromote(experiment, ctx)` — domain decides what promote means (merge config, git commit, deploy, etc.)

### discard (terminal)

The experiment is abandoned.

- **Domain hook:** `onDiscard(experiment, ctx)` — optional cleanup (git reset, delete temp files, etc.)

### Cancellation

If the agent cancels the workflow (possible on any step except `no_cancel` steps), the plugin:
1. Sets the experiment status to `cancelled`
2. Calls `onLog(experiment, ctx)` if provided — cancelled experiments are logged with no verdict
3. Does **not** call `onDiscard` — cancellation is not the same as a discard verdict
4. Adds the cancelled experiment to history (it's still useful information about what was attempted)

The `onCancel` protomcp workflow callback handles cleanup.

### Visibility During Workflow

Domain tools remain visible via `allowDuring` glob patterns. The agent can inspect data, check configurations, and do domain-specific work while inside the experiment loop. The workflow controls the experimental lifecycle. The domain tools control everything else.

## The Hook Contract

The domain implements some or all of these hooks. Only `onRun` is required.

```typescript
researchLoop({
  name: 'my-experiments',
  hooks: {
    // REQUIRED
    onRun: (args, ctx) => RunResult,

    // OPTIONAL — discipline enrichment
    detectChange: (ctx) => boolean,             // default: true (trust the agent)
    onPropose: (args, ctx) => void,              // default: no-op (receives full propose args)

    // OPTIONAL — evaluation
    onEvaluate: (runResult, ctx) => EvalResult, // default: no-op (agent self-reports)
    onCompare: (baseline, experiment, ctx) => ComparisonResult, // default: no-op

    // OPTIONAL — lifecycle
    onPromote: (experiment, ctx) => void,       // default: no-op
    onDiscard: (experiment, ctx) => void,       // default: no-op
    onLog: (experiment, ctx) => void,           // default: no-op

    // OPTIONAL — baseline (also configurable as top-level config, see below)
    getBaseline: () => unknown,                 // default: returns static baseline
  },
});
```

### Defaults Do Heavy Lifting

- `detectChange` defaults to `true` — the simplest setup trusts the agent to have changed something. Serious domains override it for structural protection against no-op runs.
- `onLog` defaults to no-op — the plugin doesn't own persistence. The domain decides storage format (JSONL, TSV, markdown, SQLite, etc.). The experiment object passed to `onLog` is the contract.
- `onEvaluate` defaults to no-op — the simplest setup relies on agent self-reporting. Structured domains provide their own evaluation logic.

### Minimum Viable Implementation

```typescript
researchLoop({
  name: 'training',
  hooks: {
    onRun: ({}, ctx) => exec('uv run train.py'),
  },
});
```

One hook. The agent edits `train.py` directly, runs training, self-reports the verdict. All discipline gates still apply.

### Full Implementation (harness-ml style)

```typescript
researchLoop({
  name: 'ml-experiment',
  runSchema: z.object({
    overlay: z.record(z.any()),
    primary_metric: z.string().default('brier'),
  }),
  proposeSchema: z.object({
    phase: z.enum(['eda', 'feature_eng', 'tuning']).optional(),
    parent_id: z.string().optional(),
  }),
  concludeSchema: z.object({
    next_steps: z.array(z.string()).optional(),
    do_not_retry_reason: z.string().optional(),
  }),
  hooks: {
    onRun: (args, ctx) => pipeline.backtest(args.overlay),
    detectChange: (ctx) => overlay.hasChanges(),
    onEvaluate: (result, ctx) => metrics.compare(result, baseline),
    onCompare: (baseline, experiment, ctx) => metrics.formatComparison(baseline, experiment),
    onPromote: (experiment, ctx) => config.mergeOverlay(experiment.overlay),
    onDiscard: (experiment, ctx) => config.resetOverlay(),
    onLog: (experiment, ctx) => journal.append(experiment),
  },
  allowDuring: ['pipeline.*', 'data.*', 'models.*', 'features.*'],
  resources: [baselineMetrics, currentConfig, experimentHistory],
  prompts: [hypothesisGuide, domainContext],
});
```

Same workflow, same discipline, radically different complexity.

## The Context Object

Passed to every hook. The domain's window into experiment state.

```typescript
interface ExperimentContext {
  // Current experiment
  experiment: {
    id: string,
    hypothesis: string,
    description?: string,
    status: 'proposed' | 'running' | 'completed' | 'cancelled',
    verdict?: 'keep' | 'discard' | 'inconclusive',
  },

  // History (previous experiments relative to current baseline)
  history: ExperimentSummary[],

  // Baseline reference — opaque to the plugin, set by domain
  baseline: unknown,

  // protomcp context passthrough (progress reporting, cancellation, etc.)
  mcp: ToolContext,
}

interface ExperimentSummary {
  id: string,
  hypothesis: string,
  verdict: 'keep' | 'discard' | 'inconclusive',
  conclusion: string,
  evalResult?: unknown,    // whatever onEvaluate returned
  runResult?: unknown,     // whatever onRun returned
  timestamp: string,
}
```

### Opaque Domain Types

`baseline`, `evalResult`, and `runResult` are all `unknown`. The plugin stores them for history and threads them through to hooks, but never interprets them. The domain's hooks produce them and the domain's hooks consume them. The plugin is just transport.

This is the core design boundary: the plugin owns the experiment lifecycle, the domain owns the semantics of what's being experimented on.

## Domain-Defined Schemas

The plugin owns discipline fields. The domain extends each step with whatever it needs. The agent sees a single unified schema per step.

```
propose tool schema     = { hypothesis: string (required) } + proposeSchema
setup_and_run schema    = runSchema (or empty)
conclude tool schema    = { conclusion: string (required), verdict: enum (required) } + concludeSchema
```

The plugin guarantees discipline fields are always present. Domain fields are additive, never conflicting. A domain can never accidentally override the requirement for a hypothesis or conclusion — structural guarantee that discipline gates can't be bypassed. At registration time, if a domain schema defines a field that collides with a plugin-owned field name (`hypothesis`, `conclusion`, `verdict`), registration fails with an explicit error.

If a schema is omitted, the step only takes the plugin's required fields. For the Karpathy case, all three are omitted. For harness-ml, all three are extended.

## Resources

### Plugin-Provided Resources

Auto-registered, the agent can read these anytime during the workflow:

| Resource URI | Description | Source |
|---|---|---|
| `experiment://current` | Current experiment state | Plugin-managed |
| `experiment://history` | Last N experiments (respects `maxHistory`) | Plugin-managed |
| `experiment://baseline` | Current baseline state | Domain's `getBaseline()`, typed by `baselineSchema` |
| `experiment://comparison` | Baseline vs current run results | Domain's `onCompare()`, available after `setup_and_run` |

The first two are plugin-managed. The last two delegate to domain hooks. If the domain doesn't provide `getBaseline` or `onCompare`, those resources are not registered — no stubs, no empty responses. The agent's resource list is always honest.

### Namespace Conventions

- `experiment://` — plugin's namespace, reserved
- `{workflow-name}://` — domain's namespace (e.g., `ml-experiment://config`, `training://metrics`)

Domain resources in the `resources` array should use the workflow name as prefix to avoid collisions.

## Prompts

### Plugin-Provided Prompts (Overridable)

| Prompt | Purpose |
|---|---|
| `experiment://how-to-hypothesize` | Guides the agent on writing good hypotheses |
| `experiment://how-to-conclude` | Guides the agent on writing useful conclusions |

Generic defaults. A domain overrides them with domain-specific guidance. A domain that wants no prompts passes an empty array.

## Full Configuration Surface

```typescript
researchLoop({
  // Identity
  name: string,                         // workflow name, prefixes all tools
  description?: string,                 // shown to agent

  // Schemas (all optional, extend plugin's required fields)
  proposeSchema?: ZodSchema,
  runSchema?: ZodSchema,
  concludeSchema?: ZodSchema,
  baselineSchema?: ZodSchema,           // types the baseline resource

  // Hooks
  hooks: {
    onRun: (args, ctx) => RunResult,    // REQUIRED
    detectChange?: (ctx) => boolean,
    onPropose?: (args, ctx) => void,
    onEvaluate?: (runResult, ctx) => EvalResult,
    onCompare?: (baseline, experiment, ctx) => ComparisonResult,
    onPromote?: (experiment, ctx) => void,
    onDiscard?: (experiment, ctx) => void,
    onLog?: (experiment, ctx) => void,
  },

  // Visibility
  allowDuring?: string[],               // tool globs visible during workflow
  blockDuring?: string[],               // tool globs hidden during workflow

  // Resources (auto-registered under {name}:// namespace)
  resources?: ResourceDef[],

  // Prompts (auto-registered, override plugin defaults)
  prompts?: PromptDef[],

  // Limits
  maxHistory?: number,                  // default 50

  // Baseline
  baseline?: unknown,                   // static initial baseline
  getBaseline?: () => unknown,          // dynamic baseline resolution
});
```

### Baseline Management

- **Static:** `baseline` set once at initialization. Simple cases.
- **Dynamic:** `getBaseline()` called before each experiment. For cases like harness-ml where the baseline changes on promote.
- **History scoping:** History resets when baseline changes (plugin detects by comparing baseline references). `maxHistory` caps the list regardless — oldest experiments drop first.

### State & Persistence

Experiment state (current experiment, history, baseline reference) is **in-memory only** within the plugin. If the MCP server restarts, plugin-managed state is lost. This is intentional — the plugin doesn't own persistence. Domains that need durable history implement it via `onLog`. The plugin's in-memory history exists to provide context to hooks and resources during a session, not as a system of record.

## Language Agnosticism

protomcp communicates over protobuf/unix sockets. research-loop is a plugin pattern, not a language-specific library. The TypeScript SDK gets the reference implementation. Python and Go SDKs get equivalent packages. The domain picks whatever SDK fits.

The `researchLoop()` function builds on protomcp's existing `workflow()`, `resource()`, `prompt()`, and middleware primitives. It adds genuine plugin logic — schema merging, inter-step state management (stashing run results), experiment context construction, and discipline gate enforcement — but the underlying transport and lifecycle are pure protomcp. Each SDK implements it idiomatically for its language (e.g., functional options in Go, class decorators in Python).

Note: Code examples in this spec use TypeScript-style pseudocode to describe the contract. They do not imply a TypeScript-first implementation. Each SDK expresses the same contract in its own idiom.

## Design Principles

1. **The plugin knows the scientific method, the domain knows the science.** The plugin enforces hypothesis → run → conclude. It never interprets what the hypothesis means, what the run produces, or what the conclusion implies.

2. **Progressive rigor without progressive complexity.** Defaults trust the agent. Overrides add structural guarantees. A one-hook setup and a ten-hook setup use the same workflow.

3. **The agent only sees MCP tools.** No CLI commands, no shell execution, no file system assumptions. The agent's experience is always: propose, run, conclude, act.

4. **Failed experiments are successful tasks.** The verdict is agent-provided because only the agent has the context to judge whether a negative result was informative. The framework rewards completing the loop, not achieving a specific outcome.

5. **The plugin doesn't own persistence.** `onLog` is a hook, not a built-in. The domain decides how and where to store experiment records. The experiment object is the contract.
