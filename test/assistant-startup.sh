#!/usr/bin/env bash
# E19: both modes use the same private network namespace and virtual X display.
set -euo pipefail
repo=$(cd -- "$(dirname -- "$0")/.." && pwd -P)
node=$(dirname "$(dirname "$(realpath -e "$(command -v node)")")")
links=()
for dir in /bin /sbin /lib /lib64; do
  if [[ -L "$dir" ]]; then links+=(--symlink "$(readlink "$dir")" "$dir"); fi
done
# Match the packaged smoke's isolation and disable GLX on the virtual display.
exec bwrap --unshare-all --die-with-parent --new-session --clearenv --cap-drop ALL \
  --ro-bind /usr /usr --ro-bind /etc/fonts /etc/fonts --proc /proc --dev /dev --tmpfs /tmp --dir /tmp/.X11-unix \
  "${links[@]}" --ro-bind "$repo" /app --ro-bind "$node" /node --chdir /app \
  --setenv PATH /node/bin:/usr/bin:/bin --setenv HOME /tmp --setenv TMPDIR /tmp --setenv LANG C.UTF-8 --setenv TZ UTC \
  timeout 180 xvfb-run -a -e /dev/stderr -s '-screen 0 1280x1024x24 -extension GLX -noreset' node test/assistant-startup.js
