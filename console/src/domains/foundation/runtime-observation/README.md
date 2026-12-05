# Runtime observation

Formal peer view: **Signals**, `#observation`, outside the Console shell.
Console has a Signals mode link; City and Agents get a shell-owned Signals link
without changes to their in-progress renderers.

Uses the existing City hardware and alert adapters and existing coordination
`useCommunication` hook. No RPC, ingestion, ACK, workflow inference or health
rules are introduced. Display switches never control acquisition. A pinned
snapshot includes communication projections atomically; evidence timestamps
remain source timestamps. Hardware readings refresh every 30 seconds, while the
shared communication hook owns its cursor and refresh lifecycle. Communication
is explicitly global; no hardware-to-agent relationship is fabricated.

Shared engine contract: `@bifrost/ui/city/observation`, ObservationSnapshot v1,
CityContent v2, registered main views and layers. Full-path hardware selection,
view, layer visibility and time are independent. Unknown freshness and failed
reads remain distinct. Earlier history cannot be reconstructed from this view.

Development fixtures live in `console/fixtures/observation`; they are not live
acceptance evidence or a production entry. Rollback: revert the additive route,
consumer and coordinated UI commit. No persisted backend state or migration.

## Signal village (UI 0.31.0)

Every route named below is read only through the UI engine (`signalSource.ts` holds the
route → `/engine/v1/<group>?read=<name>` table; ZONE-2); a route the engine does not serve fails saying so. `/api/v1/catalog/status` and `/api/v1/ci/domains` go
through the engine routes that pass them through (`/engine/v1/domains`, `/engine/v1/techtree`). Signals send no
PromQL: the trends and scrape targets name queries the engine holds (`telemetry.query`, bifrost-engine
`config/signal-queries.json`), and where no engine serves them they fail saying so. A down engine fails the read with
its reason.

The single-page village supersedes the hardware-only floor. It consumes existing
public reads: `/api/v1/catalog/status`, `/api/v1/delivery/pipelines`, each registered
`bifrost-ci-*` pipeline's `/runs`, and `/api/v1/data-husbandry`. No backend, RPC or
schema changes. The four domain judgments and data-lane verdicts are preserved,
not recomputed. CI counts cover retained records in the response's trailing
24 hours, never complete history. Failed sources remain independent and unknown.

A viewer-denied domain source shows its permission reason. No token is copied
from MCP and no privilege is widened. The 14 fallback domain slots are the catalog
baseline, not measured online domains. Signed-in access uses the existing auth.

The engine draws static City-kit buildings with all four regions on one page.
Hardware and operations poll every 30 seconds; communication retains its shared
hook. There is no game loop. Core facts remain visible; long explanations are
compact signs with full source text and timestamps in evidence. Selection and
pinning use the same ObservationSnapshot v1; no secondary source or score exists.

`observation-preview.html?scenario=village` is local recorded QA. It requires an
untracked `.observation-cache/domain-status-recorded.json` captured from a real
platform read. Other reads are captured once. RECORDED is never live acceptance.
Rollback this consumer commit and matching UI commit to restore the prior floor;
no stored backend data or migration needs reverting.

## World host integration (controlled Signals)

`useRuntimeObservationSnapshot()` from `useRuntimeObservationSnapshot.ts` exposes the
existing hardware + operations + communication composite as
`{snapshot, error}`. It mounts the original readers; there is no additional
ingest or history store. Keep its acquisition boundary mounted independently of
the display clock. Render a ready child once snapshot is available, and keep
that child's `useObservationContext(snapshot)` above navigation.

Pass its return value as `<RuntimeObservation observation={observation}/>`.
This controlled path mounts no readers and creates no private observation state.
Omitting the prop preserves the existing direct route and standalone behavior.
The UI entry `RuntimeWorld` also accepts the same observation value.

Selection, metrics, pin/resume and observation time flow through this one host.
Drawer/source-panel selection and alert visibility remain local; do not claim
these filters or source-panel IDs are restored by the Path context.
Scope/identity changes must remount/reset the host. Refresh cannot restore a
lost snapshot; show that limitation instead of treating current reads as history.

## Workload yard, database and GitOps stations (2026-11-23, UI / Signals)

`states.ts` adds other lines' public reads to the same composite snapshot:
`GET /api/v1/gitops/apps` (Argo CD sync and health, one CI-workshop station, with the resources Argo marks out of sync),
`GET /api/v1/bus/states?type=cluster.workload.changed|cluster.database.changed`
(communication line's bus ledger, v2: workload ready and version; database ready,
primary, backup, WAL archiving, last backup), polled every 60 seconds; and
`GET /api/v1/readings/evaluation?days=1&name=metric_coverage_by_namespace`
(metrics line readout, a closed day computed with every other reading on request),
read every 30 minutes. Workloads are grouped by namespace only; no domain mapping
is inferred. The bus lists only subjects that changed within its retention, and
the page says so. A failed read stays unknown with its reason. The database joins
the Data warehouse region; namespaces render as the UI's optional Workload yard
(@bifrost/ui 0.36.0); an older UI pin simply does not draw that region.
Rollback: revert this commit; no backend or stored state changes.

## Services stage (control room)

`servicesReads.ts` reads, every 30 seconds: `GET /api/v1/self-health` (platform probes, and `viewer_env`, which
picks the Trade namespace), `GET /api/v1/telemetry/overview?ns=bifrost-<env>` (Trade API rate, P99 and 5xx; the
shared Redis and PostgreSQL readings), `GET /api/v1/satellite/bus-deep?env=<env>` (trade bus consumers),
`GET /api/v1/plugins/ib-gateway/status` (deployment, redis-ib, slots), `GET /api/v1/network/sla`,
`GET /api/v1/cluster/observability` (monitoring components), and two named PromQL instants, `targets.down` (`up == 0`) and `targets.count` (`count(up)`),
for scrape targets (the full target list is several MB). Each becomes one lamp group in the Services stage, worded
by the source's own reachability, status or Prometheus `up`. These replace the retired Observability page.
Rollback: revert the commit; no backend or stored state changes.

## Flows takes over the Bus page (UI 0.112.0)

The Bus page (`#bus`) is retired; its address lands on Signals' Flows layer (`#observation?layer=flows`). Where each
of its blocks went:

| Bus page block | In Flows |
|---|---|
| Clients | Readers stage and "Needs a look" (bus/clients) |
| Contract | Topics stage: publisher, domain, readers (bus/contract) |
| Nerve map and panels | Publishers → topics → readers as groups; "waiting for an answer" and seat mail as the unanswered-letters groups; "no one listening" as unheard topics (display-only topics excluded) (bus/observe) |
| Generation | Generation stage: switch progress, each step, problem channels; a reader marked moved without a recent run in "Needs a look" (bus/nextgen) |
| Problem loop | Problem loop stage: counts, open cases one group per receiver, a case not seen in "Needs a look"; unread problem letters (bus/problems) |
| Effect | Effect stage, one group per reading (bus/effect) |
| Journey by event id | Event journey lookup under the board (`JourneyLookup.tsx`, bus/trace) |

Not carried: the live event list and the nerve map's moving pulses. Signals shows snapshots that can be pinned, and
the gate's stream has no "latest N" read; each topic's newest event and its journey stand in for them. The Console's
live layer (`bus/liveRefresh.ts`, `useBusStream.ts`, `sseParser.ts`) stays: other pages refresh through it.
