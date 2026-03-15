#!/usr/bin/env python3
"""
Polls experiments.jsonl and prints events as they appear.
Exits when target experiment count is reached.

Usage: poll-log.py <log_file> <start_count> <target_count>
"""
import sys
import json
import time
import os

log_file = sys.argv[1]
start_count = int(sys.argv[2])
target_total = start_count + int(sys.argv[3])

seen = 0

# Skip existing lines
if os.path.exists(log_file):
    with open(log_file) as f:
        seen = sum(1 for _ in f)

while True:
    if not os.path.exists(log_file):
        time.sleep(0.3)
        continue

    with open(log_file) as f:
        lines = f.readlines()

    total = len(lines)
    if total > seen:
        for line in lines[seen:total]:
            try:
                d = json.loads(line)
            except (json.JSONDecodeError, ValueError):
                continue

            e = d.get("event", "")
            if e == "tool_call":
                tool = d.get("tool", "?")
                args = d.get("args", {})
                parts = [f"{k}={repr(v)[:50]}" for k, v in args.items() if v]
                summary = ", ".join(parts)
                print(f"  > {tool}({summary})", flush=True)
            elif e == "tool_error":
                print(f"  > {d.get('tool', '?')} ERROR: {d.get('error', '?')}", flush=True)
            elif e == "propose":
                print(f"  HYPOTHESIS: {d.get('hypothesis', '?')}", flush=True)
            elif e == "conclude":
                a = d.get("accuracy", "?")
                f1 = d.get("f1", "?")
                m = d.get("model", "?")
                v = d.get("verdict", "?")
                print(f"  RESULT:  accuracy={a}  f1={f1}  model={m}", flush=True)
                print(f"  VERDICT: {v}", flush=True)
                print("", flush=True)

        seen = total

    # Check if target reached
    conclude_count = sum(1 for l in lines if '"conclude"' in l)
    if conclude_count >= target_total:
        print(f"  [target reached: {target_total - start_count} experiments]", flush=True)
        sys.exit(0)

    time.sleep(0.3)
