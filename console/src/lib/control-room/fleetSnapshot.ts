/**
 * Daily Ops Fleet Desk — role × environment board + GO|HOLD|NO-GO verdict.
 * Pure probe-lattice builders; UI and scripts should call
 * `buildFleetSnapshot` from `./buildFleetSnapshot` (core + Checklist union).
 *
 * Implementation split under `./fleetSnapshot/` — this file re-exports for
 * stable import paths (`@/lib/control-room/fleetSnapshot`).
 */
export * from './fleetSnapshot/types'
export * from './fleetSnapshot/standards'
export * from './fleetSnapshot/nav'
