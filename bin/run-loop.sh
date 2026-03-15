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
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"

if [ ! -f "$SERVER" ]; then
  echo "Error: No server.ts found in $DIR" >&2
  exit 1
fi

# Build research-loop if needed
PROJECT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
if [ ! -d "$PROJECT_DIR/dist" ]; then
  echo "Building research-loop..."
  (cd "$PROJECT_DIR" && npx tsc)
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

CLAUDE_PID=""
POLL_PID=""
PID_FILE=$(mktemp)

cleanup() {
  [ -n "$POLL_PID" ] && kill "$POLL_PID" 2>/dev/null
  [ -n "$CLAUDE_PID" ] && kill "$CLAUDE_PID" 2>/dev/null
  wait 2>/dev/null
  rm -f "$MCP_CONFIG" "$PID_FILE"
}
trap cleanup EXIT INT TERM

# Allowed tools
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

echo "==================================================="
echo " research-loop"
echo " Directory: $DIR"
echo " Target:    $TARGET experiments"
echo " Goal:      $GOAL"
echo "==================================================="
echo ""

# Launch claude — runs experiments until killed
launch_claude() {
  claude -p "$GOAL" \
    --mcp-config "$MCP_CONFIG" \
    --allowedTools "$ALLOWED_TOOLS" \
    > /dev/null 2>&1 &
  CLAUDE_PID=$!
}

launch_claude
echo "$CLAUDE_PID" > "$PID_FILE"

# Start the log poller (exits when target reached, reads PID from file to kill claude)
python3 "$SCRIPT_DIR/poll-log.py" "$LOG_FILE" "$START_COUNT" "$TARGET" "$PID_FILE" &
POLL_PID=$!

# Wait for either poller (target reached) or claude (died early)
while true; do
  # Check if poller exited (target reached)
  if ! kill -0 "$POLL_PID" 2>/dev/null; then
    # Kill claude and its entire process group
    kill "$CLAUDE_PID" 2>/dev/null
    kill -- -"$CLAUDE_PID" 2>/dev/null
    wait "$CLAUDE_PID" 2>/dev/null || true
    break
  fi

  # Check if claude died
  if ! kill -0 "$CLAUDE_PID" 2>/dev/null; then
    wait "$CLAUDE_PID" 2>/dev/null || true
    # Check if poller already done
    if ! kill -0 "$POLL_PID" 2>/dev/null; then
      break
    fi
    # Not done — relaunch
    DONE=0
    if [ -f "$LOG_FILE" ]; then
      DONE=$(($(grep -c '"conclude"' "$LOG_FILE" 2>/dev/null || echo 0) - START_COUNT))
    fi
    echo "  [relaunching — $DONE/$TARGET done]"
    launch_claude
    echo "$CLAUDE_PID" > "$PID_FILE"
  fi

  sleep 0.5
done

CLAUDE_PID=""
POLL_PID=""

# Print summary
echo ""
echo "==================================================="
echo " Done."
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
