#!/usr/bin/env bash
# Before pushing: run the console tests a change touches, the tree-wide checks, and the code-health ratchet
# (scan.sh) as CI runs it, from any checkout of bifrost-platform (the shared one or a temp ready/ worktree).
#   console/scripts/test-changed.sh [base]      base defaults to origin/main
# Why: a ready/ landing is committed in a temp worktree with no node_modules and no bifrost-ui beside
# it, so its tests could not run before CI (8-4-cadence/I11; ci-platform-ffwtq, 2026-12-07).
# node_modules: installed once per package-lock.json into BIFROST_CONSOLE_NM_CACHE and linked.
set -euo pipefail
console="$(cd "$(dirname "$0")/.." && pwd)"
repo="$(dirname "$console")"
base="${1:-origin/main}"
shared="$(cd "$(git -C "$repo" rev-parse --git-common-dir)/.." && pwd)"   # the main checkout
workspace="$(dirname "$shared")"

# bifrost-ui beside this checkout, else beside the main checkout.
if [ -z "${BIFROST_UI_DIR:-}" ]; then
  if [ -d "$repo/../bifrost-ui/dist" ]; then BIFROST_UI_DIR="$(cd "$repo/../bifrost-ui" && pwd)"; else BIFROST_UI_DIR="$workspace/bifrost-ui"; fi
fi
export BIFROST_UI_DIR
[ -d "$BIFROST_UI_DIR/dist" ] || { echo "bifrost-ui not built at $BIFROST_UI_DIR (npm run build there)" >&2; exit 2; }

# node_modules matching this checkout's lock file.
if [ ! -e "$console/node_modules" ]; then
  lock="$(shasum -a 256 "$console/package-lock.json" | cut -c1-16)"
  cache="${BIFROST_CONSOLE_NM_CACHE:-$HOME/.cache/bifrost-console-nm}/$lock"
  if [ ! -d "$cache/node_modules" ]; then
    echo "installing console dependencies for lock $lock (once) ..." >&2
    mkdir -p "$cache" && cp "$console/package.json" "$console/package-lock.json" "$cache/"
    (cd "$cache" && npm ci --no-audit --no-fund >&2)
  fi
  ln -s "$cache/node_modules" "$console/node_modules"
  echo "linked node_modules -> $cache/node_modules (untracked; do not add it)" >&2
fi
# The lock installs @bifrost/ui as a relative file: link, which points nowhere from the cache; point it here.
nm="$(cd "$console/node_modules" && pwd -P)"
[ -d "$nm/@bifrost" ] && ln -sfn "$BIFROST_UI_DIR" "$nm/@bifrost/ui"

cd "$console"
changed="$( { git diff --name-only "$base"...HEAD; git diff --name-only HEAD; git ls-files --others --exclude-standard; } | sed -n 's#^console/##p; /^src\//p' | grep -E '^src/.*\.(ts|tsx|css)$' | sort -u | while read -r f; do [ -f "$f" ] && echo "$f"; done || true)"
if [ -z "$changed" ]; then echo "no console source changed against $base"; exit 0; fi
echo "changed: $(echo "$changed" | wc -l | tr -d ' ') console files against $base" >&2

# The tests the changed files reach by import, plus the checks that read the whole tree.
tree_wide="src/lib/__tests__/cssTokens.test.ts src/lib/__tests__/materialFrames.test.ts"
# shellcheck disable=SC2086
./node_modules/.bin/vitest related --run $changed $tree_wide

# Code-health: the ratchet CI runs (scan.sh, this repo only) on this checkout, with the hits on lines added since
# base when a metric is over. scan.sh reads <root>/bifrost-platform, so a temp ready/ worktree is linked under a
# root of its own.
scan="$workspace/scripts/code-health/scan.sh"
if [ -f "$scan" ]; then
  root="$(mktemp -d)"
  trap 'rm -rf "$root"' EXIT
  ln -s "$repo" "$root/bifrost-platform"
  ln -s "$workspace/bifrost-trade-infra" "$root/bifrost-trade-infra"
  bash "$scan" --repo bifrost-platform --root "$root" --base "$base"
fi
