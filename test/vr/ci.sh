#!/bin/sh
# Usage: ci.sh <app-checkout-with-dist> <main|preview> <out-dir> <baselines-dir>
# Runs run.js offline (own network namespace, loopback only), with an empty environment and a throwaway HOME.
set -eu
[ $# -eq 4 ] || { echo "usage: $0 <repo> <main|preview> <out> <baselines>" >&2; exit 2; }
HERE=$(cd "$(dirname "$0")" && pwd)
REPO=$(cd "$1" && pwd); PROFILE=$2
mkdir -p "$3"; OUT=$(cd "$3" && pwd); BASELINES=$(realpath -m "$4")
NODE=$(command -v node)
RUN=$(mktemp -d); trap 'rm -rf "$RUN"' EXIT
mkdir "$RUN/home" "$RUN/tmp"
# Every submission first proves the gate and approve.js still refuse bad evidence.
env -i PATH="$(dirname "$NODE"):/usr/bin:/bin" HOME="$RUN/home" TMPDIR="$RUN/tmp" \
  "$NODE" --test --test-reporter=spec "$HERE/gate.test.js" "$HERE/approve.test.js" >"$OUT/negative-fixtures.log" 2>&1 \
  || { cat "$OUT/negative-fixtures.log" >&2; echo "negative fixtures failed" >&2; exit 1; }
tail -n 8 "$OUT/negative-fixtures.log"
unshare -Urn env -i PATH="$(dirname "$NODE"):/usr/bin:/bin" HOME="$RUN/home" TMPDIR="$RUN/tmp" \
  LANG=C.UTF-8 LC_ALL=C.UTF-8 TZ=UTC XDG_SESSION_TYPE=x11 \
  REPO="$REPO" EXE="$REPO/dist/linux-unpacked/archos-datalabs" PROFILE="$PROFILE" OUT="$OUT" BASELINES="$BASELINES" \
  SEED_DEFECT="${SEED_DEFECT:-}" \
  sh -c 'ip link set lo up; exec timeout 900 xvfb-run -a -s "-screen 0 2000x1200x24" "$0" "$1"' "$NODE" "$HERE/run.js"
