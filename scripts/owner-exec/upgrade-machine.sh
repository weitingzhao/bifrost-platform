#!/usr/bin/env bash
# Replace an enrolled machine's owner-exec worker with one built from
# bifrost-platform main, keeping its account, credential and service settings (KUBECONFIG
# included). enroll-machine.sh installs once and refuses an enrolled host; a
# fix in the worker (TD-619, #909) had no way onto the machine.
#
#   sudo bash scripts/owner-exec/upgrade-machine.sh <host id, e.g. work-mac>
#
# What it does, stopping at the first thing that is not right:
#   1. fetches this repository's origin/main and builds api/cmd/owner-exec from
#      a clean export of it (not the working tree, which other sessions share),
#      as the user who ran sudo, and prints that commit and the binary's digest;
#   2. keeps the running binary as owner-exec.prev, installs the new one;
#   3. restarts the service: on macOS it waits until launchd has let the old
#      one go before loading it again, and retries the load (a load right after
#      bootout failed with "Bootstrap failed: 5", 2026-12-05).
# Undo: sudo mv <dir>/owner-exec.prev <dir>/owner-exec, then restart the same way
# (rerun this script with OWNER_EXEC_RESTART_ONLY=1).
set -euo pipefail
umask 077
usage() { echo 'usage: sudo bash upgrade-machine.sh <host id>' >&2; exit 2; }
[ $# -eq 1 ] || usage
host=$1
[[ $host =~ ^[a-z][a-z0-9-]{0,30}$ ]] || usage
[ "$(id -u)" = 0 ] || { echo 'Run with sudo: the worker is a system service.' >&2; exit 2; }
case "$(uname -s)" in
  Darwin) root=/var/db/bifrost-owner-exec-host
          label="com.bifrost.owner-exec-host.$host"
          service="/Library/LaunchDaemons/$label.plist" ;;
  Linux)  root=/var/lib/bifrost-owner-exec-host
          label="bifrost-owner-exec-host-$host.service"
          service="/etc/systemd/system/$label" ;;
  *) echo "Unsupported operating system: $(uname -s)" >&2; exit 2 ;;
esac
profile="$root/$host"
execpath="$profile/owner-exec"
[ -f "$service" ] && [ -f "$execpath" ] || { echo "Host $host is not enrolled here ($service)." >&2; exit 2; }

restart() {
  if [ "$(uname -s)" = Linux ]; then
    systemctl restart "$label"
    systemctl is-active --quiet "$label"
    return
  fi
  launchctl bootout "system/$label" 2>/dev/null || true
  for _ in $(seq 1 20); do
    launchctl print "system/$label" >/dev/null 2>&1 || break
    sleep 0.5
  done
  for try in 1 2 3 4 5; do
    if launchctl bootstrap system "$service" 2>/dev/null; then return; fi
    sleep "$try"
  done
  launchctl bootstrap system "$service"
}

if [ "${OWNER_EXEC_RESTART_ONLY:-}" = 1 ]; then
  restart
  echo "Restarted $label."
  exit 0
fi

builder=${SUDO_USER:-}
[ -n "$builder" ] && [ "$builder" != root ] || { echo 'Run through sudo from your own account: the build runs as you.' >&2; exit 2; }
repo="$(cd "$(dirname "$0")/../.." && pwd)"
# Not root's TMPDIR: the build runs as the builder, who cannot enter it
# ("mkdir: …/T/tmp.…/src: Permission denied", 2026-12-05).
build=$(mktemp -d /tmp/owner-exec-build.XXXXXX)
chown "$builder" "$build"
trap 'rm -rf "$build"' EXIT
sudo -u "$builder" git -C "$repo" fetch -q origin main
commit=$(sudo -u "$builder" git -C "$repo" rev-parse origin/main)
sudo -u "$builder" mkdir "$build/src"
sudo -u "$builder" bash -c "git -C '$repo' archive '$commit' | tar -x -C '$build/src'"
sudo -u "$builder" -H bash -lc "cd '$build/src/api' && CGO_ENABLED=0 go build -trimpath -o '$build/owner-exec' ./cmd/owner-exec"
if [ "$(uname -s)" = Darwin ]; then
  digest=$(shasum -a 256 "$build/owner-exec" | awk '{print $1}')
else
  digest=$(sha256sum "$build/owner-exec" | awk '{print $1}')
fi
echo "Built owner-exec from bifrost-platform $commit, sha256 $digest"

install -o root -m 0755 "$execpath" "$execpath.prev"
install -o root -m 0755 "$build/owner-exec" "$execpath"
restart
echo "Upgraded $host to $commit. The previous worker is $execpath.prev."
echo 'Next: an agent sends a code-approved check card to this host; approve it to confirm.'
