# Pipeline report adapter

A pipeline's retained runs are read from the engine (`engineReportOptions({kind:'pipeline', pipeline})`, engineRun.ts; /engine/v1/report?kind=pipeline), the projection moved there (bifrost-engine src/report.ts pipelineReport). 2026-11-24 STG check: 24 run lists equal to the direct read. The Console's own projection (index.ts) is gone; revert that commit to bring it back.

## Exact run and independently requested logs

One run's record, results, tasks and steps are read from the engine (`engineRunReportOptions(pipeline, run)`,
engineRun.ts; /engine/v1/report?kind=run), the projection is the engine's (bifrost-engine src/report.ts runReport).
The Console's own timings projection (`run.ts`), its compare mode and the localStorage source override are gone:
where there is no engine the CI page says the run source report is not available there, and where the engine is down
it says "UI engine not reached" with the reason. The CI page's own timings (PlatformTimings) are a separate read.

A run's log tail is read from the engine (`engineReportOptions({kind:'logs', run})`, engineRun.ts; /engine/v1/report?kind=logs), the projection moved there (bifrost-engine src/report.ts runLogReport). 2026-11-24 STG check: three runs' text and last log time equal to the direct read; only each read's generated_at differs. The Console's own log projection is gone; revert that commit to bring it back.

`console/fixtures/observation-access/Reports.tsx` exposes Single run as a usable
opt-in consumer. Changing the submitted target remounts local selection/log opt-in;
it does not solve identity switching. Unknown expiry remains unknown. Production
CI pages retain their existing owner and are not migrated here. Rollback removes
the optional consumer; no backend state or permissions change.
