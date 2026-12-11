# bifrost-platform

**Bifrost Ops Platform** — AI-native environment governance control plane for [Bifrost Trade](https://github.com/weitingzhao/bifrost-trade-infra).

Manage and monitor **Development** and **Production** environments through the **Bifrost Ops Console**. The trade monitoring UI (`bifrost-trade-frontend`) remains separate.

## Prerequisites

- **Go 1.22+** — `brew install go` (macOS Apple Silicon: `/opt/homebrew/bin/go`)
- **Node 20+** — for `console/` (`npm install` in `console/`)

## Quick start

```bash
# 0. API deps (first time)
cd api && go mod tidy && go test ./...
# Build binary: cd api && make build   (not bare `go build` — main is in cmd/platform-api)

# 1. Optional: copy env for Ops capabilities probe
cp .env.example .env

# 2. Console deps (first time)
cd console && npm install && cd ..

# 3. Start platform (frees :8780 / :5180 if occupied, then runs API + Console)
./scripts/run_platform.py
# or: make start

# Console: http://127.0.0.1:5180  (default tab: **Control Room**; CI/CD overview: **Delivery**)
# API:     http://127.0.0.1:8780/health
# Context: http://127.0.0.1:8780/api/v1/context
```

### See a Console change against PROD, before it lands (read only)

A page change is checked on this machine against PROD's real ledger and readings, at 1280, 768 and 390, before it goes
to main; PROD is left only to confirm (10-cockpit/I45).

From a clean checkout (a worktree of your own; console/ resolves `@bifrost/ui` from `../bifrost-ui` beside the platform
checkout, so an older one there draws the page wrong or not at all):

```bash
# beside your platform checkout: bifrost-ui at the commit bifrost.units.yaml pins, built
git clone <gitea>/bifrost/bifrost-ui.git ../bifrost-ui          # once; use your own copy, not the shared one
PIN=$(sed -n 's/^ *bifrost-ui: {commit: \([0-9a-f]*\).*/\1/p' bifrost.units.yaml)
(cd ../bifrost-ui && git fetch && git checkout "$PIN" && npm ci && npm run build)
cd console && npm ci                       # its own node_modules: a link to the shared checkout's has an older @bifrost/ui
npm run dev:prod-read                      # says whether ../bifrost-ui is at the pin when it starts
# another origin or port: PROD_READ_TARGET=https://… PLATFORM_CONSOLE_PORT=5191 npm run dev:prod-read
```

- Read only by construction (`console/devProdRead.ts`): any method but GET and HEAD under `/api`, `/engine`, `/health`
  is answered 405 locally and never forwarded. Buttons that write fail there; that is the mode, not a bug.
- Who it reads as: with `PROD_READ_TOKEN_FILE=<path>` set, every request is signed as that file's token, which must be
  a PROD token of role **viewer**, kept outside every repository (the Owner issues it; CORE-1). Without it, the page's
  own sign-in goes through as it is; signed in to nobody, the ledger answers 401 and the page says so.
- Run it from your own worktree, on its own port; leave bdev's `platform-console` (:5180) as it is.
- With no sign-in at hand (an Agent): `LEDGER_SNAPSHOT_TARGET=http://127.0.0.1:<port>` answers the ledger's two reads
  (ledger-line, ledger-lines) from 5-approvals' `ledgerdiff -serve` PROD snapshot, no token; the page's delivery
  numbers, item table and undelivered list rest on those two alone, and every other block says not read.
- The whole page with no sign-in (snapshot mode): run a UI engine locally (`git clone …/bifrost-engine`, then
  `PLATFORM_API_URL=http://127.0.0.1:5191 PORT=8797 node src/main.ts`) and the Console with
  `PLATFORM_CONSOLE_PORT=5191 PROD_READ_SNAPSHOT=~/.bifrost/engine-snapshots/<name> PROD_READ_ENGINE=http://127.0.0.1:8797
  npm run dev:prod-read`. Open the page: every platform read it lacks is listed in the folder's `missing.txt`; the MCP
  tool `save_engine_reads name=<name>` saves them from PROD (reads about sign-in or secrets are refused); reload. Add
  `LEDGER_SNAPSHOT_TARGET` to take the ledger's lines from a `ledgerdiff -serve` snapshot instead.
- The Lobby's pages (/lobby/, every #brief address) are `lobby/`'s: the same there, with `LOBBY_PORT` for the port.
- In a delivery, write two lines: what was confirmed locally against PROD, and what is left to confirm on PROD.

With the trade dev stack running (`cd ../bifrost-trade-infra && make dev`), the matrix should show green reachability for local nginx + APIs.

```bash
curl -s 'http://127.0.0.1:8780/api/v1/matrix?env=dev' | jq .
curl -s 'http://127.0.0.1:8780/api/v1/topology?env=prod' | jq .
```

Edit network layout in `config/topology.yaml` (hosts, edges, K3s roles). Console **Runtime Map** shows hardware + software with live status.

**Delivery** tab — CI/CD dual track (near-term Mac runner vs target GitOps). **Architecture** — governance catalogs + **Copy for LLM**; hardware/scope live view is on **Runtime Map**.

## Layout

```
api/       Go control-plane API (:8780)
console/   React Utility UI (:5180) — Architecture catalogs are the single source of governance truth
lobby/     Bifrost's folder for the SDK (bifrost-sdk): the Lobby, an application of its own, with its own packages
agent/     Node agent (Phase B placeholder)
mcp/       MCP tools (Phase P2 placeholder)
config/    environments.yaml + ops-context.yaml (spine) + topology.yaml
```

## Design principles

- **Polyglot backend** (Go for platform API); **unified human UX** (Dense UI CSS tokens)
- **Read-only Phase 0** — connectivity + auth matrix (L0); no trade write paths
- **Probe, don't duplicate** — aggregate health from existing trade stack endpoints

## Related repos

| Repo | Role |
|------|------|
| [bifrost-trade-infra](../bifrost-trade-infra) | Kubernetes manifests, the Tekton pipelines (CI, delivery, landing), release scripts, agent governance |
| [bifrost-trade-frontend](../bifrost-trade-frontend) | Trade monitoring SPA |
| [bifrost-trade-api](../bifrost-trade-api) | Business APIs (probed read-only) |

See Ops Console → **Architecture → Vision / Blueprint** (includes AI Native Platform goals). All governance lives in `console/src/lib/architecture/` catalogs.

## Landing a change on main

`main` takes a change through the landing pipeline, and nobody clicks merge. Branch from the latest `main`, push the commit to `refs/heads/ready/<name>`, and the cluster does the rest: the CI gate runs the whole suite, and `bifrost-land` (the one landing pipeline for every repository, `bifrost-trade-infra/k8s/cicd/tekton/pipeline-land.yaml`) opens a pull request and, once that run is green, pushes the tested commit to `main` as a fast-forward (where the merging account is not on `main`'s push whitelist yet, it asks Gitea to merge instead). Details: `bifrost-trade-infra/docs/RELEASE.md`. A branch behind `main` is rebased by Gitea and its new commit goes through the same steps on its own; only a conflict needs you. Every commit needs a `Change-Id` trailer (a fresh worktree runs no hook: add it by hand), and a change to `config/d10.yaml` (the D10 freeze status) does not land this way. Wait on the result with `wait_for_pipeline_run`, pipeline `bifrost-land`, by commit.

A refusal says why in the last line of the run's `land` step (`get_delivery_run_logs`): a red or missing CI run, a conflict with `main`, a missing trailer, a path the lane does not take. To undo a landed change, revert the commit and push the revert to `ready/` the same way.
