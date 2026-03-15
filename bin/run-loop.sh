#!/usr/bin/env bash
set -uo pipefail

# research-loop runner
# Usage: ./run-loop.sh <directory> [num_experiments] [goal]

DIR="${1:?Usage: run-loop.sh <directory> [num_experiments] [goal]}"
TARGET="${2:-10}"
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

# MCP config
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

SEEN_FILE=$(mktemp)
CLAUDE_PID=""
POLL_PID=""

cleanup() {
  [ -n "$POLL_PID" ] && kill "$POLL_PID" 2>/dev/null; wait "$POLL_PID" 2>/dev/null
  [ -n "$CLAUDE_PID" ] && kill "$CLAUDE_PID" 2>/dev/null; wait "$CLAUDE_PID" 2>/dev/null
  rm -f "$MCP_CONFIG" "$SEEN_FILE"
}
trap cleanup EXIT INT TERM

# Allowed tools (needed for claude permissions)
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

# Count experiments already in log
START_COUNT=0
if [ -f "$LOG_FILE" ]; then
  START_COUNT=$(grep -c '"conclude"' "$LOG_FILE" 2>/dev/null || echo 0)
fi
FINISH_AT=$((START_COUNT + TARGET))

echo "==================================================="
echo " research-loop"
echo " Directory: $DIR"
echo " Target:    $TARGET experiments"
echo " Goal:      $GOAL"
echo "==================================================="
echo ""

# Track seen lines for the poller
echo "0" > "$SEEN_FILE"
if [ -f "$LOG_FILE" ]; then
  wc -l < "$LOG_FILE" | tr -d ' ' > "$SEEN_FILE"
fi

# Poller: watches JSONL, prints events, kills claude when target reached
poll_log() {
  while true; do
    if [ -f "$LOG_FILE" ]; then
      SEEN=$(cat "$SEEN_FILE")
      TOTAL=$(wc -l < "$LOG_FILE" | tr -d ' ')
      if [ "$TOTAL" -gt "$SEEN" ]; then
        NEW=$((TOTAL - SEEN))
        tail -n +"$((SEEN + 1))" "$LOG_FILE" | head -n "$NEW" | python3 -c "
import sys, json
for line in sys.stdin:
    try:
        d = json.loads(line)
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
            print('', flush=True)
    except: pass
" 2>/dev/null
        echo "$TOTAL" > "$SEEN_FILE"
      fi

      # Check if we hit the target
      DONE=$(grep -c '"conclude"' "$LOG_FILE" 2>/dev/null || echo 0)
      if [ "$DONE" -ge "$FINISH_AT" ]; then
        echo "  [target reached: $TARGET experiments]"
        # Kill claude
        [ -n "$CLAUDE_PID" ] && kill "$CLAUDE_PID" 2>/dev/null
        break
      fi
    fi
    sleep 0.3
  done
}

# Launch poller in background
poll_log &
POLL_PID=$!

# Launch claude — it runs experiments until killed
claude -p "$GOAL" \
  --mcp-config "$MCP_CONFIG" \
  --allowedTools "$ALLOWED_TOOLS" \
  > /dev/null 2>&1 &
CLAUDE_PID=$!

# Wait for claude to exit (either killed by poller or finished on its own)
wait "$CLAUDE_PID" 2>/dev/null || true
CLAUDE_PID=""

# If claude died before target, relaunch
while true; do
  if [ -f "$LOG_FILE" ]; then
    DONE=$(grep -c '"conclude"' "$LOG_FILE" 2>/dev/null || echo 0)
    if [ "$DONE" -ge "$FINISH_AT" ]; then
      break
    fi
  fi

  echo "  [relaunching — $((DONE - START_COUNT))/$TARGET experiments done]"

  claude -p "$GOAL" \
    --mcp-config "$MCP_CONFIG" \
    --allowedTools "$ALLOWED_TOOLS" \
    > /dev/null 2>&1 &
  CLAUDE_PID=$!
  wait "$CLAUDE_PID" 2>/dev/null || true
  CLAUDE_PID=""
done

# Kill poller if still running
[ -n "$POLL_PID" ] && kill "$POLL_PID" 2>/dev/null; wait "$POLL_PID" 2>/dev/null || true
POLL_PID=""

# Print summary
echo ""
echo "==================================================="
echo " Done. $TARGET experiments completed."
echo ""
if [ -f "$LOG_FILE" ]; then
  echo " Full log: $LOG_FILE"
  echo ""
  echo " ID         | Verdict      | Accuracy | F1     | Hypothesis"
  echo " -----------|--------------|----------|--------|----------------------------------"
  grep '"conclude"' "$LOG_FILE" 2>/dev/null | tail -n "$TARGET" | while IFS= read -r line; do
    python3 -c "
import sys, json
d = json.loads(sys.argv[1])
print(f\" {d.get('id','?'):10s} | {d.get('verdict','?'):12s} | {str(d.get('accuracy','?')):8s} | {str(d.get('f1','?')):6s} | {d.get('hypothesis','')[:34]}\")
" "$line" 2>/dev/null || true
  done
fi
echo "==================================================="
