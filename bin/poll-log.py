#!/usr/bin/env python3
"""
Tails experiments.jsonl and prints events as they appear.
Kills claude when target experiment count is reached.

Usage: poll-log.py <log_file> <start_count> <target_count> <pid_file>
"""
import sys
import json
import time
import os
import signal

log_file = sys.argv[1]
start_count = int(sys.argv[2])
target_total = start_count + int(sys.argv[3])
pid_file = sys.argv[4] if len(sys.argv) > 4 else None

conclude_count = start_count


def kill_claude():
    if not pid_file or not os.path.exists(pid_file):
        return
    try:
        pid = int(open(pid_file).read().strip())
    except (ValueError, FileNotFoundError):
        return
    for sig in (signal.SIGTERM, signal.SIGKILL):
        try:
            os.kill(pid, sig)
        except (ProcessLookupError, PermissionError):
            break
        time.sleep(0.2)


def format_event(d):
    e = d.get("event", "")
    if e == "tool_call":
        tool = d.get("tool", "?")
        args = d.get("args", {})
        parts = [f"{k}={repr(v)[:50]}" for k, v in args.items() if v]
        return f"  > {tool}({', '.join(parts)})"
    elif e == "tool_error":
        return f"  > {d.get('tool', '?')} ERROR: {d.get('error', '?')}"
    elif e == "propose":
        return f"  HYPOTHESIS: {d.get('hypothesis', '?')}"
    elif e == "conclude":
        a = d.get("accuracy", "?")
        f1 = d.get("f1", "?")
        m = d.get("model", "?")
        v = d.get("verdict", "?")
        return f"  RESULT:  accuracy={a}  f1={f1}  model={m}\n  VERDICT: {v}\n"
    return None


# Wait for file to exist
while not os.path.exists(log_file):
    time.sleep(0.1)

# Open file, seek to end (skip existing content)
f = open(log_file, "r")
f.seek(0, 2)

# Read new lines as they appear
while True:
    line = f.readline()
    if line:
        line = line.strip()
        if not line:
            continue
        try:
            d = json.loads(line)
        except (json.JSONDecodeError, ValueError):
            continue

        output = format_event(d)
        if output:
            print(output, flush=True)

        if d.get("event") == "conclude":
            conclude_count += 1
            if conclude_count >= target_total:
                print(f"  [target reached: {target_total - start_count} experiments]", flush=True)
                kill_claude()
                f.close()
                sys.exit(0)
    else:
        time.sleep(0.3)
