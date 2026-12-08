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
- `shared/launchd.py plan|install|prune|uninstall|status` writes one `~/Library/LaunchAgents/lan.bifrost.mcp.<name>.plist`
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
| bifrost-prometheus | 8806 | `prometheus` | viewer | PROD |
| bifrost-local | 8807 | `local` | operator | this laptop's platform-api (`127.0.0.1:8780`) |
| bifrost-approve | stdio | `approve` | admin | PROD |
| bifrost-trade-api | stdio | — | none | Trade API gateway (`TRADE_API_GATEWAY`) |

## mcp/platform

One code base, many servers: `MCP_BRIDGE_FOCUS` picks the tool surface.

| `MCP_BRIDGE_FOCUS` | Tools |
|---|---|
| empty | every platform tool (the full server) |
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

The rules have one home, [`platform/naming.json`](platform/naming.json); `src/naming.ts` judges names by them and
`npm run gen:tools` writes the findings into `api/internal/mcp/tools.json` under `naming` (`toolsJson.test.ts` keeps
them fresh). The findings are probes: they mark a name and refuse nothing. Renaming is separate work.

**Format.** `lower_snake_case`, `verb_noun`, at most 37 characters: a client calls a tool `mcp__<server>__<name>`,
the API allows 64 characters, and `mcp__bifrost-platform-stg__` takes 27.

**Verb first.** The first word is a verb from `naming.json` (`wait_for` counts as one). Each verb is a read or a
write, and the tool's level must agree: a read verb only on a `read` tool, a write verb never on one.

| Verb | Kind | Answers |
|---|---|---|
| `get_` | read | one object: one entity by its id, or one document (a summary, a reading, a view) even when it holds a list |
| `list_` | read | a collection of like items, maybe filtered; the noun is plural |
| `search_`, `find_` | read | the things matching text, or answering a question |
| `wait_for_` | read | blocks until a state or the timeout (at most 280 s a call; call again until it settles) |
| `verify_`, `check_`, `classify_`, `query_`, `read_` | read | computes an answer, changes nothing |
| `put_`, `write_`, `record_`, `send_`, `request_`, … | write | the full list and what each means is in `naming.json`; `request_` may become a card |

Noun-first names allowed: `whoami`, and `<server>_mcp_health` (each server's own health probe).

**`get_` or `list_`.** `get_` answers one object, `list_` a collection. `get_request` and `list_requests` (one and
many of the same noun) are the intended pair, not a mix. A mix is a collection under `get_` (`get_laws`), or
`list_` with a word that is not a plural noun (`list_pending`). Plural means the last word ends in `s` and is not
in `not_plural`: `status`, `freshness`, and `logs`, `readings`, `capabilities`, which name one document.

**The noun is the domain object.** The words after the verb name the object the tool acts on, as the platform
names it in the tool's route: at least one of them appears among the route's words, compared singular. A
qualifier after it is fine (`get_cluster_summary` on `/api/v1/cluster/`). `nouns.aliases` lists the words that
name the same object as a route word: an approval is a `request` for an `action`, a question has an `answer`, a
`deployment` is a workload, so `get_request` on `/api/v1/approvals/{id}` passes. A tool with no route, or only a wildcard route, cannot be judged; it is
listed in `naming.unjudged.noun_route`.

**One tool, one server.** A name on two or more servers is a finding. The home is the full server
(`bifrost-platform`) for every tool the platform registers: every session in the workspace mounts the full
server, so another server carrying the name is the copy. The finding names it in `home`. `across_slices`: two or
more other servers carry it; `slice_of_full`: the full server and one other. The fix is not a rename: the copy
stops carrying the tool, either by leaving the workspace mounts (`.mcp.json`, 11-station) and
`shared/servers.json`, or by being cut to the tools the full server does not have. That is how the kubernetes,
redis and postgres slices went on 2026-12-08 (Foundation D32): 8 calls in 247 sessions against 40,926 on the
full server. `bifrost-platform-stg` is the same code against STG, another environment, not a
duplicate. `platform_mcp_health` is exempt: same name, a different answer per server.

The probes (`naming.findings[].probe`): `format`, `verb`, `verb_level`, `get_collection`, `list_single`,
`noun_route`, `duplicate` (with `kind`, `servers` and `home`). Completeness: `naming.judged_tools` is how many
tools were judged, `naming.unjudged` the tools a probe could not judge, and `naming.outside` the servers not
judged: `bifrost-trade-api` (`mcp/trade`, its own package) is not in `tools.json`.

**A finding that stays.** Renaming moves every caller (skills, hooks, docs, `CAPABILITIES.md`) and every open
session's tool list for no change in behaviour, so a name from before v2 stays and the rules bind new tools; a
kept name is renamed only together with a change to what the tool does. `naming.json` `kept.entries` lists each
with its probe and reason (with how many files name it). `gen:tools` writes them to `naming.kept` (each finding
with its `reason`) and `naming.kept_counts`, apart from `naming.findings` and `naming.counts`, which are the open
ones. A kept entry that no longer matches a finding is listed in `naming.kept_stale`, and a test fails until it
is deleted. As of 2026-12-08 there are 0 open findings and 31 kept: 20 `get_collection`, 4 `verb`
(`gitops_*`, `market_data_*`), 6 `noun_route` (`ask_owner`, `report_status`, `request_work`, `find_by_task`,
`list_pending`, `query_prometheus`), 1 `list_single` (`list_pending`).

**Every tool carries its route.** A registration passes its metadata (`level`, `method`, `route`, `role`,
`phase`) after the handler (`reg`), or a bridge calls `recordMeta` for the tools it registers on its own server;
`LEVEL_OF_UNMETERED` in `toolRegistry.ts` is the level of the few that carry none yet. A tool whose contract in
`config/domain-ownership.json` names a route and whose registration does not shows up on line-capabilities as
`gaps.route_unread` (2026-12-08: 52 → 0).

Alerts and scrape targets are the full server's `get_telemetry_alerts` and `get_telemetry_targets`; the
prometheus bridge carries only `query_prometheus` (its `list_alerts` and `list_targets` read the same routes and
were removed, 2026-12-08).

### Catalog

| Endpoint | Purpose |
|---|---|
| `GET /api/v1/mcp/tools` | tool list with permission levels (from `api/internal/mcp/tools.json`) |

The Console's MCP Contract page (`#mcp-contract`) reads it. `find_capability` searches the tools of the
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
