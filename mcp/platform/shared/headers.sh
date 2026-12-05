#!/bin/sh
# A client's headersHelper for a shared MCP server (launchd.py):  headers.sh <port>
# prints {"Authorization": "Bearer <connection key>", "X-Bifrost-Session": <thread>, "X-Bifrost-Harness": <harness>}.
# The connection key is the file the server's supervisor made for that port (supervisor.ts connectionKey: 0600,
# not a platform credential); the platform token never leaves the server. The thread follows sessionId.ts:
# CODEX_THREAD_ID, else CLAUDE_CODE_HOST_SESSION_ID. A part it cannot fill is left out.
port=$1
dir=${MCP_KEY_DIR:-"$HOME/Library/Application Support/bifrost-mcp"}
key=''
case "$port" in *[!0-9]* | '') ;; *) [ -f "$dir/$port.key" ] && key=$(tr -d ' \n' < "$dir/$port.key") ;; esac
harness=claude
thread=${CLAUDE_CODE_HOST_SESSION_ID:-}
if [ -n "${CODEX_THREAD_ID:-}" ]; then thread=$CODEX_THREAD_ID; harness=codex; fi
case "$thread" in codex-*) harness=codex ;; esac
out=''
add() { out="$out${out:+, }\"$1\": \"$2\""; }
printf '%s' "$key" | grep -Eq '^[0-9a-f]{64}$' && add Authorization "Bearer $key"
printf '%s' "$thread" | grep -Eq '^[A-Za-z0-9._:-]{1,128}$' && { add X-Bifrost-Session "$thread"; add X-Bifrost-Harness "$harness"; }
echo "{$out}"
