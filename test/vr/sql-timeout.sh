#!/bin/sh
# Focused offline E18 probe: sh test/vr/sql-timeout.sh <pinned-preview-dir> <new-output-dir>
set -eu
[ "$#" -eq 2 ] || { echo "usage: $0 <pinned-preview-dir> <new-output-dir>" >&2; exit 2; }
REPO=$(cd "$(dirname "$0")/../.." && pwd -P)
PREVIEW=$(cd "$1" && pwd -P)
NODE=$(command -v node)
mkdir "$2"
OUT=$(cd "$2" && pwd -P)
RUN=$(mktemp -d)
mkdir "$RUN/home" "$RUN/tmp"
archive=$PREVIEW/resources/app.asar
# Same offline Preview input as E18's size-boundary evidence (#239).
printf '%s  %s\n' 8a79e5b2fdb49fe816f1e255fe9d1209f7e0b2c9913edc7ddd297f2c74853238 "$archive" | sha256sum -c
asar=$REPO/node_modules/.bin/asar
cp -a --reflink=auto "$PREVIEW" "$RUN/app"
if [ "${VR_SQL_TIMEOUT_UNINSTRUMENTED:-0}" != 1 ]; then
  # Only the parser in the scratch copy is instrumented; production handlers and watchdog are untouched.
  "$asar" extract "$archive" "$RUN/src"
  "$NODE" "$REPO/test/vr/sql-timeout-fixture.js" "$RUN/src/ddlparse.js"
  "$asar" pack "$RUN/src" "$RUN/instrumented.asar"
  chmod u+w "$RUN/app/resources"
  mv -f "$RUN/instrumented.asar" "$RUN/app/resources/app.asar"
  chmod u-w "$RUN/app/resources"
fi
sha256sum "$RUN/app/resources/app.asar"
unshare -Urn env -i PATH="$(dirname "$NODE"):/usr/bin:/bin" HOME="$RUN/home" TMPDIR="$RUN/tmp" \
  LANG=C.UTF-8 LC_ALL=C.UTF-8 TZ=UTC XDG_SESSION_TYPE=x11 \
  REPO="$REPO" EXE="$RUN/app/archos-datalabs" PROFILE=preview OUT="$OUT" BASELINES="$RUN/baselines" \
  VR_SQL_TIMEOUT_PROBE=1 ER_DDL_BUDGET_MS=1000 \
  sh -c 'ip link set lo up; exec timeout 100 xvfb-run -a -s "-screen 0 2000x1200x24" "$0" "$1"' "$NODE" "$REPO/test/vr/run.js"