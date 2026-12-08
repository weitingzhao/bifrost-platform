# Bifrost MCP servers

Model Context Protocol servers that let agents (Claude Code, Codex) use platform-api and the Trade API
with the same auth contract as the Console. Three packages:

| Package | Server name(s) | Transport | Owner (config/domain-ownership.json) |
|---|---|---|---|
| `mcp/platform` | `bifrost-platform`, `bifrost-platform-stg`, the focus bridges, `bifrost-local`, `bifrost-approve` | shared HTTP (launchd) / stdio | foundation |
| `mcp/trade` | `bifrost-trade-api` | stdio | payload |
| `mcp/unifi` | `mcp-server-unifi` | stdio, not mounted in `.mcp.json` | foundation |

The client config is the workspace `.mcp.json` (entity in `bifrost-trade-infra/agent-config/`, owned by
11-station); `agent-config/scripts/check_mcp_cutover.py` checks it against `mcp/platform/shared/servers.json`.

## How a session reaches a server

Most servers are **shared**: one process per server for every session on this machine, kept up by launchd.

```
session ──HTTP 127.0.0.1:<port>/mcp──▶ supervisor.ts (MCP_SUPERVISOR_HTTP=<port>)
                                         └─ child: index.ts (MCP_HTTP=<unix socket>) ──▶ platform-api
```

- `shared/servers.json` lists each shared server: its port and the env its child runs with. No token is in it.
- `shared/launchd.py plan|install|uninstall|status` writes one `~/Library/LaunchAgents/lan.bifrost.mcp.<name>.plist`
  per entry and prints the `.mcp.json` entries that use them.
- `shared/headers.sh <port>` is the client's `headersHelper`: it sends the session id
  (`X-Bifrost-Session`, `X-Bifrost-Harness`) and the connection key the supervisor keeps for that port
  (a 0600 file; not a platform credential).
- The HTTP server serves loopback only, refuses any request carrying `Origin`, and compares the
  connection key in constant time (`src/httpServe.ts`).
- The supervisor follows `origin/main`: every 5 minutes (`CHECK_MS`) it looks whether the MCP code changed,
  prepares that commit in `~/.cache/bifrost-mcp/runtime/<sha>`, starts a new child, sends new requests to it
  and stops the old one after its last call (at most 30 min). In shared mode clients keep their tool list
  until they reconnect (`/mcp`). `MCP_SUPERVISOR_PIN=<sha>` holds one commit (rollback).

`bifrost-approve` and `bifrost-trade-api` stay **stdio** (one process per session, started by the client).

| Server | Port | Focus | Token key | Points at |
|---|---|---|---|---|
| bifrost-platform | 8801 | full | operator | PROD platform-api |
| bifrost-platform-stg | 8802 | full | STG operator | STG platform-api |
| bifrost-kubernetes | 8803 | `kubernetes` | operator | PROD |
| bifrost-redis | 8804 | `redis` | viewer | PROD |
| bifrost-postgres | 8805 | `postgres` | viewer | PROD |
| bifrost-prometheus | 8806 | `prometheus` | viewer | PROD |
| bifrost-local | 8807 | `local` | operator | this laptop's platform-api (`127.0.0.1:8780`) |
| bifrost-approve | stdio | `approve` | admin | PROD |
| bifrost-trade-api | stdio | — | none | Trade API gateway (`TRADE_API_GATEWAY`) |

## mcp/platform

One code base, many servers: `MCP_BRIDGE_FOCUS` picks the tool surface.

| `MCP_BRIDGE_FOCUS` | Tools |
|---|---|
| empty | every platform tool (the full server) |
| `kubernetes`, `redis`, `postgres` | an allow-list in `src/focusBridges.ts` |
| `prometheus` | `src/prometheusBridge.ts` (has `query_prometheus`, which the full server has not) |
| `local` | `src/registerLocal.ts`: bdev sessions and the local git bridge |
| `approve` | `src/registerApprove.ts`: the chat approval tools (`channel` is always `chat`) |

Any other value makes the server exit 1, so a typo on a read-only bridge cannot become the full
operator surface (TD-225).

### Writes

A write first asks `POST /api/v1/approvals`. The platform sets each action's tier per namespace and
environment (`GET /api/v1/actions`): tier B runs at once, C and D become a card for the Owner. The API
refuses a C/D call that carries no approval (403 `approval required`), so the tier holds even if the MCP
server is wrong. Locally the server refuses writes it has no mapping for (`src/writeGate.ts`). There is no
write switch: `MCP_WRITES` was removed in cleanup wave 1 (2026-11-11) and is ignored if set.

Never through MCP (also enforced by `preflight.js` and platform-api; D10 is BLOCKED): writes to
`ib:operator:cmd`, Redis daemon control streams (`bifrost:daemon:*:control`), Monitor
`POST /api/monitor/control/*`, trade order placement.

### Token

A server reads one platform token and never hands it out. With `PLATFORM_TOKEN_ENV_KEY` set (every
entry in `servers.json` sets it) only that key is read, so an inherited operator or admin token cannot
widen a read-only bridge (TD-225). The key is looked up in this order:

1. the process environment;
2. `~/.config/bifrost/mcp-tokens.env`, only when its mode is exactly 0600;
3. `bifrost-platform/.env`, only when `PLATFORM_API_URL` is loopback.

Without `PLATFORM_TOKEN_ENV_KEY` the server takes the operator key, then the admin key
(`src/tokenResolve.ts`). There are no default tokens.

### Environment

| Variable | Read by | Meaning |
|---|---|---|
| `PLATFORM_API_URL` | server | platform-api base; default `http://127.0.0.1:8780` |
| `PLATFORM_TOKEN_ENV_KEY` | server | the one token key this server reads (see Token) |
| `PLATFORM_CONSOLE_URL` | server | Console base for links (`get_brief`, approval hints); else from `/health` |
| `MCP_BRIDGE_FOCUS` | server | tool surface (see above) |
| `MCP_LAW_BRIEF` | server | `off` skips loading the law brief into the server instructions (STG server, tests) |
| `MCP_HTTP`, `MCP_HTTP_KEY` | server | serve MCP over HTTP on a port or Unix socket; set by the supervisor |
| `MCP_AUTO_RELOAD` | stdio server | `on`/`off`: leave when `origin/main` changed the MCP code (`src/mcpReload.ts`; on by default in a Claude session) |
| `MCP_SUPERVISOR_HTTP` | supervisor | shared mode on this port (launchd sets it) |
| `MCP_SUPERVISOR_PIN` | supervisor | run this commit and never move |
| `MCP_SUPERVISOR_START`, `MCP_SUPERVISOR_CHECK_MS`, `MCP_SUPERVISOR_IDLE_MS`, `MCP_SUPERVISOR_CACHE` | supervisor | tests only |
| `MCP_KEY_DIR` | supervisor | where connection keys are kept |
| `MCP_DUMP_TOOLS`, `MCP_DUMP_TOOL_TEXT` | `npm run gen:tools`, platform-api | write the tool catalog / tool text and exit |

### Develop

```bash
cd mcp/platform
npm install
npm run type-check
npm test                 # node --test; get_brief's tests also need console/node_modules
npm run gen:tools        # after adding or changing a tool: rewrites api/internal/mcp/tools.json
```

A new tool lands on `main` through `ready/<name>` like any platform change; shared servers pick it up within
`CHECK_MS`, and a session sees it after `/mcp` reconnect.

### Naming

A tool's name says whether it reads or writes; `src/toolLevels.test.ts` holds the rule against `tools.json`.

| Prefix | Meaning |
|---|---|
| `get_` | one thing, or one reading |
| `list_`, `search_`, `find_` | a collection, filtered |
| `wait_for_` | blocks until a state or the timeout (capped at 280 s on every transport; call again until it settles) |
| `verify_`, `check_`, `classify_`, `query_`, `read_` | computes an answer, changes nothing |
| any other verb (`send_`, `put_`, `record_`, `request_`, `drain_`, …) | a write; `request_` asks for a card |

A read never takes a write verb and a write never takes a read verb. `market_data_doctor`,
`platform_mcp_health` and `whoami` are reads named before the rule. Every tool has a level
(`read`, `routine`, `confirm`); it gives the protocol annotations a client reads (`readOnlyHint`,
`destructiveHint`).

The same platform route can be a tool on two servers: the prometheus bridge's `list_alerts` and
`list_targets` read the routes of the full server's `get_telemetry_alerts` and `get_telemetry_targets`
with the viewer token. They keep their names (the ownership map and the capability directory cite them).

### Catalog

| Endpoint | Purpose |
|---|---|
| `GET /api/v1/mcp/tools` | tool list with permission levels (from `api/internal/mcp/tools.json`) |
| `GET /api/v1/mcp/status` | which servers exist and how they are reached |

The Console's MCP Contract page (`#mcp-contract`) reads both. `find_capability` searches the tools of the
server it runs on, names the other servers' tools that match (from `tools.json`), and the capability directory
(`bifrost-trade-infra/agent-config/CAPABILITIES.md`).

## mcp/trade — bifrost-trade-api

Read-only proxy to the Trade API gateway: six domains (`monitor`, `docs`, `ops`, `account`, `market`,
`research`; `src/index.ts`, mirrors `config/trade-api-domains.yaml`). The workspace config points it at
STG (`https://stg.trader.bifrost.lan`); `TRADE_AGENT_CATALOG_URL` is the platform's
`GET /api/v1/trade-agent/catalog`.

```bash
cd mcp/trade
npm install
TRADE_API_GATEWAY=https://stg.trader.bifrost.lan npm start
```

## mcp/unifi

UniFi network tools over platform-api `/api/v1/network/*`: reads, and two writes (`unifi_client_fixed_ip`,
`unifi_firewall_apply`). Parked: it is the D9 network execution path, not mounted in `.mcp.json` until the Owner
opens it (`agent-config/.mcp.json.README.md`). Its writes skip `src/writeGate.ts` but not the platform guard:
both routes are catalogued actions, and `unifi_firewall_apply` is tier D, so a call without an approval answers
403. Before mounting it: send writes through the platform package's write gate so a C/D write becomes a card,
and pin its token to one key (`PLATFORM_TOKEN_ENV_KEY`, TD-225); it takes the operator token, else the admin one.
