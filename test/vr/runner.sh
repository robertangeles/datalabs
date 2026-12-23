#!/usr/bin/env bash
# Invoked from a trusted base checkout. The candidate never supplies this launcher.
set -euo pipefail
export PATH="$(dirname "$(command -v node)"):/usr/bin:/bin"
mode=${1:?usage: runner.sh build/replay <candidate> <private-output> [baseline-dir]}
source=$(realpath -e "${2:?missing candidate}")
out=$(realpath -e "${3:?missing private output directory}")
policy=$(cd -- "$(dirname -- "$0")" && pwd -P)
node=$(dirname "$(dirname "$(realpath -e "$(command -v node)")")")
[[ -d "$out" && -z "$(/usr/bin/ls -A -- "$out")" ]] || { echo 'VR output must be an empty private directory'; exit 2; }

sandbox=(bwrap --unshare-all --die-with-parent --new-session --clearenv --cap-drop ALL
  --ro-bind /usr /usr --proc /proc --dev /dev --tmpfs /tmp
  --ro-bind /etc/os-release /etc/os-release --ro-bind /etc/fonts /etc/fonts
  --ro-bind "$node" /vr-node --setenv PATH /vr-node/bin:/usr/bin:/bin
  --setenv HOME /tmp --setenv TMPDIR /tmp --setenv LANG C.UTF-8)
# Ubuntu and Arch are both usr-merged, but their lib64 symlinks differ.
for path in /bin /sbin /lib /lib64; do
  if [[ -L "$path" ]]; then sandbox+=(--symlink "$(readlink "$path")" "$path"); fi
done
# Avoid loading an NVIDIA EGL backend when the sandbox intentionally has no GPU devices.
mesa=/usr/share/glvnd/egl_vendor.d/50_mesa.json
if [[ -f "$mesa" && -f /usr/share/glvnd/egl_vendor.d/10_nvidia.json ]]; then
  sandbox+=(--tmpfs /usr/share/glvnd/egl_vendor.d --ro-bind "$mesa" "$mesa")
fi

if [[ "$mode" == build ]]; then
  # Shares the host network for dependency retrieval. Use only on ephemeral hosted runners.
  if ! "${sandbox[@]}" --share-net --ro-bind /etc/resolv.conf /etc/resolv.conf \
      --ro-bind /etc/ssl/certs /etc/ssl/certs --ro-bind "$source" /candidate \
      --tmpfs /candidate/.git --bind "$out" /work --chdir /work \
      /bin/bash -euc 'cp -a /candidate/. .; npm ci --no-audit --no-fund; ./node_modules/.bin/electron-builder --linux dir --publish never' \
      >"$out/build.log" 2>&1; then
    echo 'VR build or dependency setup failed (package/test coverage not verified).'
    exit 2
  fi
  exit 0
fi
[[ "$mode" == replay ]] || { echo 'Unrecognized VR runner mode'; exit 2; }

# The package and version metadata are PR inputs; the executable Playwright driver is from base.
# Reject redirected mount sources before entering the namespace.
app="$source/dist/linux-unpacked"
electron="$source/node_modules/electron/package.json"
for path in "$app" "$app/archos-datalabs" "$electron"; do
  [[ "$(realpath -e -- "$path" 2>/dev/null)" == "$path" ]] || { echo 'VR package input missing or redirected'; exit 2; }
done
[[ -x "$app/archos-datalabs" && -f "$electron" ]] || { echo 'VR package input incomplete'; exit 2; }
playwright="$policy/../../node_modules/playwright-core"
[[ -f "$playwright/package.json" ]] || { echo 'VR trusted Playwright dependency missing'; exit 2; }

baselines=${4:-$policy/baselines}
baseline_mount=(--dir /baselines)
if [[ -d "$baselines" ]]; then baseline_mount=(--ro-bind "$baselines" /baselines); fi
# Freeze the generated root (including an empty /baselines) after mounting writable /out.
status=0
"${sandbox[@]}" --ro-bind "$policy" /vr-policy --ro-bind "$app" /app/dist/linux-unpacked \
  --ro-bind "$playwright" /app/node_modules/playwright-core \
  --ro-bind "$electron" /app/node_modules/electron/package.json \
  "${baseline_mount[@]}" --bind "$out" /out --remount-ro / \
  --setenv SEED_DEFECT "${SEED_DEFECT:-}" \
  /bin/sh /vr-policy/ci.sh /app main /out /baselines >"$out/runner.log" 2>&1 || status=$?
# Never echo app logs, error details, paths or screenshot data into a public workflow.
case $status in
  0) echo 'VR PASS: approved baselines match and all scenarios covered';;
  1) echo 'VR FAIL: scenario, comparison, coverage or runner failed (exit 1)';;
  3) echo 'VR PARTIAL: declared coverage gaps (exit 3; not a pass)';;
  4) echo 'VR UNAPPROVED: baselines not reviewed (exit 4; not a pass)';;
  *) echo 'VR infrastructure failure (not a pass)';;
esac
exit "$status"
