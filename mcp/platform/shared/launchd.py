#!/usr/bin/env python3
"""Shared MCP servers under launchd: one supervisor per servers.json entry, for every session on this machine.

  python3 launchd.py plan        what install would write, and the .mcp.json entries that use the servers
  python3 launchd.py install     write ~/Library/LaunchAgents/lan.bifrost.mcp.<name>.plist and load them, then prune
  python3 launchd.py prune       unload and remove the agents whose entry left servers.json (a retired server)
  python3 launchd.py uninstall   unload and remove them (sessions then need .mcp.json back on stdio)
  python3 launchd.py status      each server: loaded, pid, and /healthz through its port

Each runs `node <workspace>/bifrost-platform/mcp/platform/src/supervisor.ts` with MCP_SUPERVISOR_HTTP=<port>
(supervisor.ts mainHttp). No token goes into a plist: a server reads its own (tokenResolve.ts).

A client reaches one with {"type": "http", "url": "http://127.0.0.1:<port>/mcp", "headersHelper": "headers.sh <port>"}
(`plan` prints them). headers.sh sends the session (X-Bifrost-Session / X-Bifrost-Harness) and the connection key
the supervisor keeps for that port (supervisor.ts connectionKey, a 0600 file; not a platform credential). The
platform token stays in the server, read as the stdio server read it. bifrost-approve and bifrost-trade-api stay stdio.

Undo: .mcp.json back to the stdio entries, then uninstall.
"""
import json
import os
import plistlib
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
WORKSPACE = HERE.parents[3]
SUPERVISOR = WORKSPACE / 'bifrost-platform' / 'mcp' / 'platform' / 'src' / 'supervisor.ts'
AGENTS = Path.home() / 'Library' / 'LaunchAgents'
LOGS = Path.home() / 'Library' / 'Logs' / 'bifrost-mcp'
LABEL = 'lan.bifrost.mcp.'


def servers() -> dict:
    data = json.loads((HERE / 'servers.json').read_text())
    return {k: v for k, v in data.items() if not k.startswith('_')}


def retired() -> list[str]:
    """Installed agents with no servers.json entry: a server that was retired (the kubernetes, redis and
    postgres slices, Foundation D32) keeps running from its old plist until it is booted out."""
    keep = servers()
    return sorted(n for p in AGENTS.glob(f'{LABEL}*.plist') if (n := p.name[len(LABEL):-len('.plist')]) not in keep)


def prune(uid: int) -> None:
    for name in retired():
        launchctl('bootout', f'gui/{uid}/{LABEL}{name}')
        (AGENTS / f'{LABEL}{name}.plist').unlink(missing_ok=True)
        print(f'{name}: retired, removed')


def plist(name: str, spec: dict, node: str) -> dict:
    env = {
        **spec['env'],
        'MCP_SUPERVISOR_HTTP': str(spec['port']),
        'BIFROST_WORKSPACE': str(WORKSPACE),
        # git for the runtime copies, npm for a new lock's install.
        'PATH': f'{Path(node).parent}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin',
        'HOME': str(Path.home()),
    }
    return {
        'Label': LABEL + name,
        'ProgramArguments': [node, str(SUPERVISOR)],
        'EnvironmentVariables': env,
        'WorkingDirectory': str(WORKSPACE),
        'RunAtLoad': True,
        'KeepAlive': True,
        'ThrottleInterval': 10,
        'StandardOutPath': str(LOGS / f'{name}.log'),
        'StandardErrorPath': str(LOGS / f'{name}.log'),
    }


def client_entry(spec: dict) -> dict:
    # An absolute path: the client runs the helper as a shell command, and whether it expands ${...} there
    # is not established.
    helper = str(WORKSPACE / 'bifrost-platform' / 'mcp' / 'platform' / 'shared' / 'headers.sh')
    return {'type': 'http', 'url': f'http://127.0.0.1:{spec["port"]}/mcp', 'headersHelper': f'{helper} {spec["port"]}'}


def node_path() -> str:
    node = shutil.which('node')
    if not node:
        sys.exit('node not on PATH')
    return os.path.realpath(node) if 'Cellar' not in node else node


def launchctl(*args: str) -> subprocess.CompletedProcess:
    return subprocess.run(['launchctl', *args], capture_output=True, text=True)


def main() -> None:
    cmd = sys.argv[1] if len(sys.argv) > 1 else 'plan'
    uid = os.getuid()
    node = node_path()
    if cmd == 'plan':
        for name, spec in servers().items():
            print(f'# {AGENTS / (LABEL + name)}.plist')
            print(plistlib.dumps(plist(name, spec, node)).decode())
        print(json.dumps({'mcpServers': {n: client_entry(s) for n, s in servers().items()}}, indent=2))
    elif cmd == 'install':
        AGENTS.mkdir(parents=True, exist_ok=True)
        LOGS.mkdir(parents=True, exist_ok=True)
        for name, spec in servers().items():
            path = AGENTS / f'{LABEL}{name}.plist'
            path.write_bytes(plistlib.dumps(plist(name, spec, node)))
            launchctl('bootout', f'gui/{uid}/{LABEL}{name}')
            r = launchctl('bootstrap', f'gui/{uid}', str(path))
            print(f'{name}: {"loaded" if r.returncode == 0 else "FAILED " + r.stderr.strip()} (port {spec["port"]})')
        prune(uid)
    elif cmd == 'prune':
        prune(uid)
    elif cmd == 'uninstall':
        for name in servers():
            launchctl('bootout', f'gui/{uid}/{LABEL}{name}')
            (AGENTS / f'{LABEL}{name}.plist').unlink(missing_ok=True)
            print(f'{name}: removed')
    elif cmd == 'status':
        for name, spec in servers().items():
            r = launchctl('print', f'gui/{uid}/{LABEL}{name}')
            pid = next((line.split('=')[1].strip() for line in r.stdout.splitlines() if line.strip().startswith('pid =')), '-')
            try:
                with urllib.request.urlopen(f'http://127.0.0.1:{spec["port"]}/healthz', timeout=3) as h:
                    health = h.read().decode()
            except Exception as e:  # noqa: BLE001 - status prints whatever went wrong
                health = f'unreachable ({e.__class__.__name__})'
            print(f'{name}: {"loaded" if r.returncode == 0 else "not loaded"} pid={pid} port={spec["port"]} {health}')
        for name in retired():
            print(f'{name}: retired (no servers.json entry), still installed: run prune')
    else:
        sys.exit(__doc__)


if __name__ == '__main__':
    main()
