#!/usr/bin/env bash
# The ZONE-2 reading of the Console and the Lobby together (console/scripts/zone2-direct-reads.ts), as JSON; --summary: without the files.
set -euo pipefail
cd "$(dirname "$0")/../console"
exec npx tsx scripts/zone2-direct-reads.ts src ../lobby/src "$@"
