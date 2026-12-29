#!/usr/bin/bash
# Verify fail-closed policy without changing the host sysctl or reaching any relay.
set -euo pipefail
launcher=$(realpath "$(dirname "$0")/../build/app-openai-launch.sh")
base=(--unshare-all --uid 0 --gid 0 --die-with-parent --clearenv --setenv PATH /usr/bin
  --ro-bind /usr /usr --symlink usr/lib /lib64 --symlink usr/bin /bin --dev /dev --proc /proc
  --ro-bind "$launcher" /launch.sh)
expect_refusal() {
  local reason=$1 output rc=0
  shift
  output=$(bwrap "${base[@]}" "$@" -- /launch.sh /nonexistent-stage \
    "$(printf '%040d' 0)" "$(printf '%064d' 0)" 192.0.3.1 2>&1) || rc=$?
  if [[ $rc != 1 || $output != 'OpenAI launcher refused: kernel.yama.ptrace_scope=3 is required.' ]]; then
    printf 'FAIL %s: expected tracing policy refusal; got exit %s: %s\n' "$reason" "$rc" "$output" >&2
    exit 1
  fi
  printf 'PASS %s: launch refused before opening the stage\n' "$reason"
}
policy=$(cat /proc/sys/kernel/yama/ptrace_scope 2>/dev/null || :)
if [[ $policy != 3 ]]; then
  expect_refusal "host tracing policy ${policy:-unavailable}"
fi
expect_refusal 'missing tracing policy' --tmpfs /proc
if [[ -n $policy ]]; then
  expect_refusal 'non-kernel policy file claiming mode 3' \
    --ro-bind-data 3 /proc/sys/kernel/yama/ptrace_scope 3< <(printf '3\n')
fi
