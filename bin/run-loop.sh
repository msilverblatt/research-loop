#!/usr/bin/env bash
set -uo pipefail

# research-loop runner
# Usage: ./run-loop.sh <directory> [num_loops] [goal]

DIR="${1:?Usage: run-loop.sh <directory> [num_loops] [goal]}"
LOOPS="${2:-10}"
GOAL="${3:-Improve the model accuracy and f1 score}"

DIR="$(cd "$DIR" && pwd)"
SERVER="$DIR/server.ts"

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

cleanup() { rm -f "$MCP_CONFIG"; }
trap cleanup EXIT

# Allow all tools from the research-loop MCP server + file editing
# Tool names use dots internally but MCP exposes them with various separators.
# Use a permissive pattern to cover all naming conventions.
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

echo "==================================================="
echo " research-loop"
echo " Directory: $DIR"
echo " Loops:     $LOOPS"
echo " Goal:      $GOAL"
echo "==================================================="
echo ""

# Write prompt template to a temp file to avoid quoting hell
PROMPT_FILE=$(mktemp)
trap 'rm -f "$MCP_CONFIG" "$PROMPT_FILE"' EXIT

for i in $(seq 1 "$LOOPS"); do
  echo "---------------------------------------------------"
  echo " Experiment $i / $LOOPS"
  echo "---------------------------------------------------"

  cat > "$PROMPT_FILE" <<PEOF
You are running experiment $i of $LOOPS.

Your goal: $GOAL

RULES:
- You MUST use the experiment workflow tools (experiment.propose, experiment.setup_and_run, experiment.conclude, then experiment.promote or experiment.discard)
- Read the iris://train-script resource to see the current state
- Read experiment://history to see what has been tried before
- Read experiment://baseline to see the current baseline metrics
- State a CLEAR hypothesis about what you expect to change and why
- Make ONE focused change to train.py per experiment
- After seeing results, write a meaningful conclusion
- If this is experiment 1, run the baseline first without making changes, then promote it

IMPORTANT:
- Only change ONE thing at a time
- Do NOT repeat experiments that were already tried (check history)
- Your hypothesis must be specific and testable
- After concluding, choose promote (if improved) or discard (if not)

When done, output a single summary line in this exact format:
RESULT: [experiment_id] | [verdict] | [accuracy] | [f1] | [hypothesis_summary]
PEOF

  PROMPT=$(cat "$PROMPT_FILE")

  # Run claude non-interactively with the MCP server
  echo "  [starting claude...]"
  RESULT=""
  if RESULT=$(claude -p "$PROMPT" \
    --mcp-config "$MCP_CONFIG" \
    --allowedTools "$ALLOWED_TOOLS" \
    2>&1); then
    echo "  [claude finished]"
  else
    echo "  [claude exited with code $?]"
  fi

  if [ -z "$RESULT" ]; then
    echo "  [no output from claude]"
  else
    # Extract and print the RESULT line
    SUMMARY=$(echo "$RESULT" | grep "^RESULT:" | tail -1 || true)
    if [ -n "$SUMMARY" ]; then
      echo "$SUMMARY"
    else
      echo "$RESULT" | tail -10
    fi
  fi

  echo ""
done

echo "==================================================="
echo " Done. $LOOPS experiments completed."
echo "==================================================="
