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

cleanup() {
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
PROMPT="You are running autonomous experiments.

Your goal: $GOAL

Use the experiment workflow:
1. Read iris://train-script to see the current training script
2. Read experiment://history and experiment://baseline for context
3. Call experiment.propose with a hypothesis
4. Edit train.py with ONE focused change
5. Call experiment.setup_and_run
6. Review results, call experiment.conclude with verdict
7. Call experiment.promote (if improved) or experiment.discard (if not)

Rules:
- One change at a time
- Do not repeat what has been tried (check history)
- If this is the first experiment, establish a baseline without changes"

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
  # stdout suppressed, stderr shown (contains server telemetry: tool calls)
  claude -p "$PROMPT" \
    --mcp-config "$MCP_CONFIG" \
    --allowedTools "$ALLOWED_TOOLS" \
    > /dev/null &
  CLAUDE_PID=$!
  wait "$CLAUDE_PID" 2>/dev/null || true
  CLAUDE_PID=""

  # Read new log entries written by the server during this iteration
  if [ -f "$LOG_FILE" ]; then
    AFTER=$(wc -l < "$LOG_FILE" | tr -d ' ')
    if [ "$AFTER" -gt "$BEFORE" ]; then
      SKIP=$((BEFORE + 1))
      tail -n +"$SKIP" "$LOG_FILE" | while IFS= read -r line; do
        EVENT=$(echo "$line" | python3 -c "import sys,json; d=json.load(sys.stdin); print(d.get('event',''))" 2>/dev/null || echo "")
        if [ "$EVENT" = "propose" ]; then
          HYP=$(echo "$line" | python3 -c "import sys,json; print(json.load(sys.stdin).get('hypothesis',''))" 2>/dev/null || echo "?")
          echo "  HYPOTHESIS: $HYP"
        elif [ "$EVENT" = "conclude" ]; then
          VERDICT=$(echo "$line" | python3 -c "import sys,json; print(json.load(sys.stdin).get('verdict',''))" 2>/dev/null || echo "?")
          ACC=$(echo "$line" | python3 -c "import sys,json; print(json.load(sys.stdin).get('accuracy',''))" 2>/dev/null || echo "?")
          F1=$(echo "$line" | python3 -c "import sys,json; print(json.load(sys.stdin).get('f1',''))" 2>/dev/null || echo "?")
          MODEL=$(echo "$line" | python3 -c "import sys,json; print(json.load(sys.stdin).get('model',''))" 2>/dev/null || echo "?")
          echo "  RESULT:     accuracy=$ACC  f1=$F1  model=$MODEL"
          echo "  VERDICT:    $VERDICT"
        fi
      done
    else
      echo "  [no experiment data recorded]"
    fi
  else
    echo "  [no log file found]"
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
