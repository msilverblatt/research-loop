#!/usr/bin/env bash
set -uo pipefail

# research-loop runner
# Usage: ./run-loop.sh <directory> [num_loops] [goal]

DIR="${1:?Usage: run-loop.sh <directory> [num_loops] [goal]}"
LOOPS="${2:-10}"
GOAL="${3:-Improve the model accuracy and f1 score}"

DIR="$(cd "$DIR" && pwd)"
SERVER="$DIR/server.ts"
LOG_FILE="$DIR/experiments.jsonl"

if [ ! -f "$SERVER" ]; then
  echo "Error: No server.ts found in $DIR" >&2
  exit 1
fi

# Build research-loop if needed
SCRIPT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
if [ ! -d "$SCRIPT_DIR/dist" ]; then
  echo "Building research-loop..."
  (cd "$SCRIPT_DIR" && npx tsc)
fi

# MCP config for this session
MCP_CONFIG=$(mktemp)
cat > "$MCP_CONFIG" <<EOF
{
  "mcpServers": {
    "research-loop": {
      "command": "pmcp",
      "args": ["run", "$SERVER"],
      "cwd": "$DIR"
    }
  }
}
EOF

CLAUDE_PID=""
TAIL_PID=""

cleanup() {
  if [ -n "$TAIL_PID" ] && kill -0 "$TAIL_PID" 2>/dev/null; then
    kill "$TAIL_PID" 2>/dev/null
    wait "$TAIL_PID" 2>/dev/null
  fi
  if [ -n "$CLAUDE_PID" ] && kill -0 "$CLAUDE_PID" 2>/dev/null; then
    kill "$CLAUDE_PID" 2>/dev/null
    wait "$CLAUDE_PID" 2>/dev/null
  fi
  rm -f "$MCP_CONFIG"
}

trap cleanup EXIT INT TERM

# Allow all tools from the research-loop MCP server + file editing
ALLOWED_TOOLS="mcp__research-loop__experiment.propose"
ALLOWED_TOOLS="$ALLOWED_TOOLS,mcp__research-loop__experiment.setup_and_run"
ALLOWED_TOOLS="$ALLOWED_TOOLS,mcp__research-loop__experiment.conclude"
ALLOWED_TOOLS="$ALLOWED_TOOLS,mcp__research-loop__experiment.promote"
ALLOWED_TOOLS="$ALLOWED_TOOLS,mcp__research-loop__experiment.discard"
ALLOWED_TOOLS="$ALLOWED_TOOLS,mcp__research-loop__experiment.cancel"
ALLOWED_TOOLS="$ALLOWED_TOOLS,mcp__research-loop__experiment_propose"
ALLOWED_TOOLS="$ALLOWED_TOOLS,mcp__research-loop__experiment_setup_and_run"
ALLOWED_TOOLS="$ALLOWED_TOOLS,mcp__research-loop__experiment_conclude"
ALLOWED_TOOLS="$ALLOWED_TOOLS,mcp__research-loop__experiment_promote"
ALLOWED_TOOLS="$ALLOWED_TOOLS,mcp__research-loop__experiment_discard"
ALLOWED_TOOLS="$ALLOWED_TOOLS,mcp__research-loop__experiment_cancel"
ALLOWED_TOOLS="$ALLOWED_TOOLS,Read,Edit,Write"

# Prompt — no output format instructions. The server logs everything.
PROMPT="Run exactly ONE experiment, then stop.

Your goal: $GOAL

Steps:
1. Read experiment://history and experiment://baseline for context
2. Read iris://train-script to see the current training script
3. Call experiment.propose with a hypothesis
4. Edit train.py with ONE focused change
5. Call experiment.setup_and_run
6. Review results, call experiment.conclude with verdict
7. Call experiment.promote (if improved) or experiment.discard (if not)
8. STOP. Do not start another experiment.

Rules:
- One change at a time
- Do not repeat what has been tried (check history)
- If there is no experiment history yet, establish a baseline without changes"

echo "==================================================="
echo " research-loop"
echo " Directory: $DIR"
echo " Loops:     $LOOPS"
echo " Goal:      $GOAL"
echo "==================================================="
echo ""

for i in $(seq 1 "$LOOPS"); do
  echo "--- Experiment $i / $LOOPS ---"

  # Count log lines before this iteration
  BEFORE=0
  if [ -f "$LOG_FILE" ]; then
    BEFORE=$(wc -l < "$LOG_FILE" | tr -d ' ')
  fi

  # Run claude in background so ctrl-c can interrupt
  claude -p "$PROMPT" \
    --mcp-config "$MCP_CONFIG" \
    --allowedTools "$ALLOWED_TOOLS" \
    > /dev/null 2>&1 &
  CLAUDE_PID=$!

  # Poll the log file for new lines, printing events as they happen
  TAIL_PID=""
  (
    SEEN="$BEFORE"
    while kill -0 "$CLAUDE_PID" 2>/dev/null; do
      if [ -f "$LOG_FILE" ]; then
        TOTAL=$(wc -l < "$LOG_FILE" | tr -d ' ')
        if [ "$TOTAL" -gt "$SEEN" ]; then
          tail -n +"$((SEEN + 1))" "$LOG_FILE" | head -n "$((TOTAL - SEEN))" | while IFS= read -r line; do
            python3 -c "
import sys, json
try:
    d = json.loads(sys.argv[1])
    e = d.get('event', '')
    if e == 'tool_call':
        tool = d.get('tool', '?')
        args = d.get('args', {})
        summary = ', '.join(f'{k}={repr(v)[:50]}' for k, v in args.items() if v) if args else ''
        print(f'  > {tool}({summary})', flush=True)
    elif e == 'tool_error':
        print(f'  > {d.get(\"tool\", \"?\")} ERROR: {d.get(\"error\", \"?\")}', flush=True)
    elif e == 'propose':
        print(f'  HYPOTHESIS: {d.get(\"hypothesis\", \"?\")}', flush=True)
    elif e == 'conclude':
        v = d.get('verdict', '?')
        a = d.get('accuracy', '?')
        f = d.get('f1', '?')
        m = d.get('model', '?')
        print(f'  RESULT:  accuracy={a}  f1={f}  model={m}', flush=True)
        print(f'  VERDICT: {v}', flush=True)
except: pass
" "$line" 2>/dev/null
          done
          SEEN="$TOTAL"
        fi
      fi
      sleep 0.3
    done
  ) &
  TAIL_PID=$!

  # Wait for claude to finish
  wait "$CLAUDE_PID" 2>/dev/null || true
  CLAUDE_PID=""

  # Give tail a moment to catch up, then kill it
  sleep 0.5
  if [ -n "$TAIL_PID" ] && kill -0 "$TAIL_PID" 2>/dev/null; then
    kill "$TAIL_PID" 2>/dev/null
    wait "$TAIL_PID" 2>/dev/null || true
  fi

  echo ""
done

echo "==================================================="
echo " Done. $LOOPS experiments completed."
echo ""
if [ -f "$LOG_FILE" ]; then
  echo " Full log: $LOG_FILE"
  echo ""
  # Print summary table
  echo " ID         | Verdict      | Accuracy | F1     | Hypothesis"
  echo " -----------|--------------|----------|--------|----------------------------------"
  grep '"conclude"' "$LOG_FILE" 2>/dev/null | while IFS= read -r line; do
    python3 -c "
import sys, json
d = json.loads(sys.argv[1])
print(f\" {d.get('id','?'):10s} | {d.get('verdict','?'):12s} | {str(d.get('accuracy','?')):8s} | {str(d.get('f1','?')):6s} | {d.get('hypothesis','')[:34]}\")
" "$line" 2>/dev/null || true
  done
fi
echo "==================================================="
