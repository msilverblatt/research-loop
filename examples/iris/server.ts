/**
 * Iris experiment server — minimal research-loop example.
 *
 * The agent edits train.py to test different models and hyperparameters.
 * This server enforces experiment discipline through the workflow —
 * the agent discovers the steps through tool visibility.
 *
 * Run: pmcp dev server.ts
 */
import { execSync } from 'node:child_process';
import { readFileSync, appendFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resource, run, telemetrySink } from 'protomcp';
import type { ToolCallEvent } from 'protomcp';
import { researchLoop } from '../../src/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TRAIN_SCRIPT = resolve(__dirname, 'train.py');
const LOG_FILE = resolve(__dirname, 'experiments.jsonl');

// --- State restoration from previous sessions ---

function loadLog(): any[] {
  if (!existsSync(LOG_FILE)) return [];
  return readFileSync(LOG_FILE, 'utf-8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map(line => { try { return JSON.parse(line); } catch { return null; } })
    .filter(Boolean);
}

const pastLog = loadLog();
const pastExperiments = pastLog.filter(e => e.event === 'conclude');
const lastPromoted = [...pastExperiments].reverse().find(e => e.verdict === 'keep');

let lastTrainContent: string | null = null;
let baselineMetrics: Record<string, number> | null = null;

if (lastPromoted && lastPromoted.accuracy != null) {
  baselineMetrics = { accuracy: lastPromoted.accuracy, f1: lastPromoted.f1 };
}

// --- Experiment workflow ---

researchLoop({
  name: 'experiment',
  description: 'Run Iris classification experiments by editing train.py',
  startCounter: pastExperiments.length,

  hooks: {
    onRun: () => {
      const output = execSync(`python3 ${TRAIN_SCRIPT}`, {
        cwd: __dirname,
        encoding: 'utf-8',
        timeout: 30_000,
      });
      const lines = output.trim().split('\n');
      const result = JSON.parse(lines[lines.length - 1]);
      lastTrainContent = readFileSync(TRAIN_SCRIPT, 'utf-8');
      return result;
    },

    detectChange: () => {
      const currentContent = readFileSync(TRAIN_SCRIPT, 'utf-8');
      if (lastTrainContent === null) {
        lastTrainContent = currentContent;
        return true;
      }
      return currentContent !== lastTrainContent;
    },

    onEvaluate: (runResult: any) => {
      if (!baselineMetrics) return { improved: null, message: 'No baseline yet' };
      return {
        improved: runResult.accuracy > baselineMetrics.accuracy || runResult.f1 > baselineMetrics.f1,
        delta: {
          accuracy: runResult.accuracy - baselineMetrics.accuracy,
          f1: runResult.f1 - baselineMetrics.f1,
        },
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
      if (experiment.runResult) {
        baselineMetrics = {
          accuracy: experiment.runResult.accuracy,
          f1: experiment.runResult.f1,
        };
      }
    },

    onPropose: (args: any) => {
      process.stderr.write(`[rl] HYPOTHESIS: ${args.hypothesis}\n`);
      appendFileSync(LOG_FILE, JSON.stringify({
        event: 'propose',
        hypothesis: args.hypothesis,
        timestamp: new Date().toISOString(),
      }) + '\n');
    },

    onLog: (experiment: any) => {
      const a = experiment.runResult?.accuracy ?? '?';
      const f1 = experiment.runResult?.f1 ?? '?';
      const m = experiment.runResult?.model ?? '?';
      const v = experiment.verdict ?? 'cancelled';
      process.stderr.write(`[rl] RESULT:  accuracy=${a}  f1=${f1}  model=${m}\n`);
      process.stderr.write(`[rl] VERDICT: ${v}\n`);
      appendFileSync(LOG_FILE, JSON.stringify({
        event: 'conclude',
        id: experiment.id,
        hypothesis: experiment.hypothesis,
        verdict: experiment.verdict ?? 'cancelled',
        accuracy: experiment.runResult?.accuracy ?? null,
        f1: experiment.runResult?.f1 ?? null,
        model: experiment.runResult?.model ?? null,
        conclusion: experiment.conclusion,
        timestamp: new Date().toISOString(),
      }) + '\n');
    },

    getBaseline: () => baselineMetrics,
  },

  maxHistory: 20,
});

// --- Domain resources ---

resource({
  uri: 'iris://train-script',
  name: 'Training Script',
  description: 'Current contents of train.py — the file you edit to run experiments.',
  mimeType: 'text/x-python',
  handler: () => readFileSync(TRAIN_SCRIPT, 'utf-8'),
});

resource({
  uri: 'iris://all-experiments',
  name: 'All Experiments',
  description: 'Complete experiment history across all sessions.',
  mimeType: 'application/json',
  handler: () => {
    const history = loadLog().filter(e => e.event === 'conclude');
    return JSON.stringify(history, null, 2);
  },
});

// --- Telemetry: live output to stderr ---

telemetrySink((event: ToolCallEvent) => {
  if (event.phase === 'start') {
    const args = event.args ?? {};
    const parts = Object.entries(args)
      .filter(([, v]) => v)
      .map(([k, v]) => `${k}=${JSON.stringify(v).slice(0, 50)}`)
      .join(', ');
    process.stderr.write(`[rl] > ${event.toolName}(${parts})\n`);
  } else if (event.phase === 'error') {
    process.stderr.write(`[rl] > ${event.toolName} ERROR: ${event.error?.message ?? 'unknown'}\n`);
  }
});

run();
