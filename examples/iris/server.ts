/**
 * Iris experiment server — minimal research-loop example.
 *
 * The agent edits train.py to test different models and hyperparameters.
 * This server enforces experiment discipline: hypothesis before run,
 * conclusion after run, change required between runs.
 *
 * Run: pmcp dev server.ts
 */
import { execSync } from 'node:child_process';
import { readFileSync, appendFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resource, run, telemetrySink } from 'protomcp';
import type { ToolCallEvent } from 'protomcp';
import { researchLoop } from '../../src/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TRAIN_SCRIPT = resolve(__dirname, 'train.py');
const LOG_FILE = resolve(__dirname, 'experiments.jsonl');

// Track the last train.py content to detect changes
let lastTrainContent: string | null = null;
let baselineMetrics: Record<string, number> | null = null;

// Initialize empty log file
writeFileSync(LOG_FILE, '');

// Register the experiment workflow
researchLoop({
  name: 'experiment',
  description: 'Run Iris classification experiments by editing train.py',

  hooks: {
    onRun: () => {
      // Execute train.py and parse JSON output
      const output = execSync(`python3 ${TRAIN_SCRIPT}`, {
        cwd: __dirname,
        encoding: 'utf-8',
        timeout: 30_000,
      });

      // Last line is the JSON result
      const lines = output.trim().split('\n');
      const result = JSON.parse(lines[lines.length - 1]);

      // Update last known content
      lastTrainContent = readFileSync(TRAIN_SCRIPT, 'utf-8');

      return result;
    },

    detectChange: () => {
      const currentContent = readFileSync(TRAIN_SCRIPT, 'utf-8');
      if (lastTrainContent === null) {
        // First run — snapshot the content, allow it
        lastTrainContent = currentContent;
        return true;
      }
      return currentContent !== lastTrainContent;
    },

    onEvaluate: (runResult: any) => {
      if (!baselineMetrics) return { improved: null, message: 'No baseline yet' };

      const delta = {
        accuracy: runResult.accuracy - baselineMetrics.accuracy,
        f1: runResult.f1 - baselineMetrics.f1,
      };

      return {
        improved: delta.accuracy > 0 || delta.f1 > 0,
        delta,
        baseline: baselineMetrics,
        experiment: { accuracy: runResult.accuracy, f1: runResult.f1 },
      };
    },

    onCompare: (baseline: any, experiment: any) => {
      const bl = baseline ?? { accuracy: 0, f1: 0 };
      const exp = experiment.runResult ?? {};
      return {
        baseline: { accuracy: bl.accuracy, f1: bl.f1 },
        experiment: { accuracy: exp.accuracy, f1: exp.f1 },
        delta: {
          accuracy: (exp.accuracy ?? 0) - (bl.accuracy ?? 0),
          f1: (exp.f1 ?? 0) - (bl.f1 ?? 0),
        },
      };
    },

    onPromote: (experiment: any) => {
      // New baseline = the promoted experiment's metrics
      if (experiment.runResult) {
        baselineMetrics = {
          accuracy: experiment.runResult.accuracy,
          f1: experiment.runResult.f1,
        };
      }
    },

    onPropose: (args: any) => {
      const entry = {
        event: 'propose',
        id: null,
        hypothesis: args.hypothesis,
        timestamp: new Date().toISOString(),
      };
      appendFileSync(LOG_FILE, JSON.stringify(entry) + '\n');
    },

    onLog: (experiment: any) => {
      const entry = {
        event: 'conclude',
        id: experiment.id,
        hypothesis: experiment.hypothesis,
        verdict: experiment.verdict ?? 'cancelled',
        accuracy: experiment.runResult?.accuracy ?? null,
        f1: experiment.runResult?.f1 ?? null,
        model: experiment.runResult?.model ?? null,
        conclusion: experiment.conclusion,
        timestamp: new Date().toISOString(),
      };
      appendFileSync(LOG_FILE, JSON.stringify(entry) + '\n');
    },

    getBaseline: () => baselineMetrics,
  },

  maxHistory: 20,
});

// Extra resource: show train.py contents so the agent knows what to edit
resource({
  uri: 'iris://train-script',
  name: 'Training Script',
  description: 'Current contents of train.py — the file you edit to run experiments.',
  mimeType: 'text/x-python',
  handler: () => readFileSync(TRAIN_SCRIPT, 'utf-8'),
});

// Log all tool calls to the JSONL log file (read by the runner script in real-time)
telemetrySink((event: ToolCallEvent) => {
  if (event.phase === 'start') {
    const entry = {
      event: 'tool_call',
      tool: event.toolName,
      args: event.args ?? {},
      timestamp: new Date().toISOString(),
    };
    appendFileSync(LOG_FILE, JSON.stringify(entry) + '\n');
  } else if (event.phase === 'error') {
    const entry = {
      event: 'tool_error',
      tool: event.toolName,
      error: event.error?.message ?? 'unknown',
      timestamp: new Date().toISOString(),
    };
    appendFileSync(LOG_FILE, JSON.stringify(entry) + '\n');
  }
});

// Start the MCP server
run();
