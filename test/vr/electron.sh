#!/usr/bin/env bash
# Only loopback, the virtual display and this launch's profile cross the driver boundary.
set -eu
dist=$(dirname "$EXE")
box=(bwrap --unshare-user --unshare-pid --die-with-parent --new-session --cap-drop ALL
  --ro-bind /usr /usr --dev /dev --proc /proc --tmpfs /tmp
  --ro-bind /etc/fonts /etc/fonts --ro-bind /etc/os-release /etc/os-release
  --ro-bind "$dist" "$dist" --bind "$ER_USER_DATA" "$ER_USER_DATA"
  --ro-bind /tmp/.X11-unix /tmp/.X11-unix --ro-bind "$XAUTHORITY" /tmp/auth
  --setenv XAUTHORITY /tmp/auth --setenv HOME /tmp --setenv TMPDIR /tmp)
for path in /bin /sbin /lib /lib64; do
  if [[ -L "$path" ]]; then box+=(--symlink "$(readlink "$path")" "$path"); fi
done
if [[ $PROFILE == demo ]]; then
  box+=(--ro-bind /candidate /candidate --ro-bind /stub-dialogs.js /stub-dialogs.js)
fi
exec "${box[@]}" --remount-ro / --chdir /tmp /bin/sh -ec '
  for private in /out /baselines /vr-policy; do test ! -e "$private"; done
  exec "$@"
' sh "$EXE" "$@"