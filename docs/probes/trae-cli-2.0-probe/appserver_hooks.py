#!/usr/bin/env python3
"""Print traecli 0.223.0 hooks/list for a working directory (no login / no model call).

Usage: TRAE_HOME=<isolated home> python3 appserver_hooks.py [cwd]
Requires an installed plugin (e.g. llm-wiki) under TRAE_HOME.
"""
import json, os, select, subprocess, sys, time

cwd = sys.argv[1] if len(sys.argv) > 1 else os.getcwd()
proc = subprocess.Popen(
    ['traecli', 'app-server', '--listen', 'stdio://'],
    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
    cwd=cwd, env=dict(os.environ), text=False,
)

def send(obj):
    proc.stdin.write((json.dumps(obj) + '\n').encode())
    proc.stdin.flush()

def wait_for(want_id, timeout=15):
    end = time.time() + timeout
    while time.time() < end:
        ready, _, _ = select.select([proc.stdout], [], [], 0.2)
        if not ready:
            continue
        line = proc.stdout.readline()
        if not line:
            return None
        try:
            d = json.loads(line)
        except Exception:
            continue
        if d.get('id') == want_id:
            return d
    return None

try:
    send({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
        "clientInfo": {"name": "trae-hooks-probe", "title": "Trae hooks probe", "version": "0.1.0"},
        "capabilities": {"experimentalApi": True},
    }})
    if not wait_for(1):
        sys.exit('initialize timed out')
    send({"jsonrpc": "2.0", "method": "initialized", "params": {}})
    time.sleep(0.2)
    send({"jsonrpc": "2.0", "id": 2, "method": "hooks/list", "params": {"cwds": [cwd]}})
    response = wait_for(2, 20)
    if not response:
        sys.exit('hooks/list timed out')
    print(json.dumps(response, ensure_ascii=False, indent=2))
finally:
    try:
        proc.stdin.close()
    except Exception:
        pass
    time.sleep(0.3)
    proc.terminate()
    try:
        proc.wait(timeout=3)
    except Exception:
        proc.kill()
