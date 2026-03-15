#!/usr/bin/env bash
set -euo pipefail

# research-loop runner
# Usage: ./run-loop.sh <directory> [num_loops] [goal]
#
# Starts the MCP server, then runs Claude in a loop — each iteration
# proposes a hypothesis, runs an experiment, and concludes.

DIR="${1:?Usage: run-loop.sh <directory> [num_loops] [goal]}"
LOOPS="${2:-10}"
GOAL="${3:-Improve the model's accuracy and f1 score.}"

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

# MCP config for this session — tells claude to connect to our server
MCP_CONFIG=$(mktemp)
cat > "$MCP_CONFIG" <<MCPEOF
{
  "mcpServers": {
    "research-loop": {
      "command": "pmcp",
      "args": ["run", "$SERVER"],
      "cwd": "$DIR"
    }
  }
}
MCPEOF

trap 'rm -f "$MCP_CONFIG"' EXIT

echo "═══════════════════════════════════════════════════"
echo " research-loop"
echo " Directory: $DIR"
echo " Loops:     $LOOPS"
echo " Goal:      $GOAL"
echo "═══════════════════════════════════════════════════"
echo ""

for i in $(seq 1 "$LOOPS"); do
  echo "───────────────────────────────────────────────────"
  echo " Experiment $i / $LOOPS"
  echo "───────────────────────────────────────────────────"

  PROMPT="You are running experiment $i of $LOOPS.

Your goal: $GOAL

RULES:
- You MUST use the experiment workflow tools (experiment.propose, experiment.setup_and_run, experiment.conclude, then experiment.promote or experiment.discard)
- Read the iris://train-script resource to see the current state
- Read experiment://history to see what has been tried before
- Read experiment://baseline to see the current baseline metrics
- State a CLEAR hypothesis about what you expect to change and why
- Make ONE focused change to train.py per experiment
- After seeing results, write a meaningful conclusion
- If this is experiment 1, run the baseline first (propose 'establish baseline', run without changes, conclude, promote)

IMPORTANT:
- Only change ONE thing at a time
- Do NOT repeat experiments that were already tried (check history)
- Your hypothesis must be specific and testable
- After concluding, choose promote (if improved) or discard (if not)

When done, output a single summary line in this exact format:
RESULT: [experiment_id] | [verdict] | [accuracy] | [f1] | [hypothesis_summary]"

  # Run claude non-interactively with the MCP server
  RESULT=$(claude -p "$PROMPT" \
    --mcp-config "$MCP_CONFIG" \
    --allowedTools "mcp__research-loop__experiment.propose,mcp__research-loop__experiment.setup_and_run,mcp__research-loop__experiment.conclude,mcp__research-loop__experiment.promote,mcp__research-loop__experiment.discard,mcp__research-loop__experiment.cancel,Read,Edit,Write" \
    2>/dev/null) || true

  # Extract and print the RESULT line
  SUMMARY=$(echo "$RESULT" | grep "^RESULT:" | tail -1)
  if [ -n "$SUMMARY" ]; then
    echo "$SUMMARY"
  else
    # No structured output — print last few lines
    echo "$RESULT" | tail -5
  fi

  echo ""
done

echo "═══════════════════════════════════════════════════"
echo " Done. $LOOPS experiments completed."
echo "═══════════════════════════════════════════════════"
