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
INTERRUPTED=false

cleanup() {
  INTERRUPTED=true
  [ -n "$CLAUDE_PID" ] && kill "$CLAUDE_PID" 2>/dev/null
  wait 2>/dev/null
  rm -f "$MCP_CONFIG"
}
trap cleanup INT TERM
trap 'rm -f "$MCP_CONFIG"' EXIT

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
experiments_done() {
  if [ -f "$LOG_FILE" ]; then
    grep -c '"conclude"' "$LOG_FILE" 2>/dev/null || echo 0
  else
    echo 0
  fi
}

START_COUNT=$(experiments_done)
FINISH_AT=$((START_COUNT + TARGET))

echo "==================================================="
echo " research-loop"
echo " Directory: $DIR"
echo " Target:    $TARGET experiments"
echo " Goal:      $GOAL"
echo "==================================================="
echo ""

# Main loop: launch claude, let it run, check experiment count, relaunch if needed
while [ "$INTERRUPTED" = false ]; do
  DONE=$(experiments_done)
  if [ "$DONE" -ge "$FINISH_AT" ]; then
    break
  fi

  # Launch claude — filter stderr to only show [rl] prefixed lines from our server
  claude -p "$GOAL" \
    --mcp-config "$MCP_CONFIG" \
    --allowedTools "$ALLOWED_TOOLS" \
    2>&1 >/dev/null | grep --line-buffered '^\[rl\]' | sed 's/^\[rl\] //' &
  CLAUDE_PID=$!

  # Wait for claude to exit
  wait "$CLAUDE_PID" 2>/dev/null || true
  CLAUDE_PID=""

  # Check if interrupted
  if [ "$INTERRUPTED" = true ]; then
    break
  fi

  # Check if target reached
  DONE=$(experiments_done)
  if [ "$DONE" -ge "$FINISH_AT" ]; then
    break
  fi

  COMPLETED=$((DONE - START_COUNT))
  echo "  [relaunching — $COMPLETED/$TARGET done]"
done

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
