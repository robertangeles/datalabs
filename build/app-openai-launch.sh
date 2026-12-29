#!/usr/bin/env -S -i PATH=/usr/bin /usr/bin/bash
# Private product entry for a reviewed source stage. Never forwards arguments to Electron.
set -euo pipefail
umask 077
# Only Yama mode 3 permanently denies tracing, including from parent processes.
policy=/proc/sys/kernel/yama/ptrace_scope
if [[ $(stat -f -c %T -- "$policy" 2>/dev/null) != proc ]] ||
   ! awk '$5 ~ /^\/proc\/sys(\/kernel(\/yama(\/ptrace_scope)?)?)?$/ {exit 1}' /proc/self/mountinfo ||
   ! IFS= read -r scope 2>/dev/null <"$policy" || [[ $scope != 3 ]]; then
  printf 'OpenAI launcher refused: kernel.yama.ptrace_scope=3 is required.\n' >&2
  exit 1
fi
case ${1-} in
  --isolate)
    [[ $0 == /app/build/app-openai-launch.sh && $2 != "$(readlink /proc/self/ns/net)" ]]
    [[ $(ip -o link show | wc -l) == 1 && -n $(ip -o link show lo) && -S /proc/self/fd/0 ]]
    printf '%s\n' 'table inet app { chain output { type filter hook output priority filter; policy drop;' '}' '}' | nft -f -
    printf 'hosts: files\npasswd: files\ngroup: files\n' > /etc/nsswitch.conf
    printf 'app:x:1000:1000:DataLabs:/scratch/home:/bin/bash\n' > /etc/passwd
    printf 'app:x:1000:\n' > /etc/group
    dbus-uuidgen --ensure=/etc/machine-id
    exec bwrap --unshare-user --uid 1000 --gid 1000 --unshare-pid --cap-drop ALL --die-with-parent \
      --bind / / --proc /proc --dev /dev --tmpfs /dev/shm -- /bin/bash "$0" --run
    ;;
  --run)
    [[ $0 == /app/build/app-openai-launch.sh && $(id -u) == 1000 && -S /proc/self/fd/0 ]]
    mkdir -m 700 -p "$HOME/profile" "$XDG_RUNTIME_DIR"
    sway --unsupported-gpu -c /dev/null </dev/null >/scratch/sway.log 2>&1 & display=$!
    shopt -s nullglob
    for _ in {1..100}; do
      kill -0 "$display"
      wayland=("$XDG_RUNTIME_DIR"/wayland-[0-9])
      if [[ ${#wayland[@]} == 1 && -S ${wayland[0]} ]]; then
        export WAYLAND_DISPLAY=${wayland[0]##*/}
        exec python3 -I /app/build/app-openai-channel.py main \
          /app/node_modules/electron/dist/electron --ozone-platform=wayland --disable-gpu --user-data-dir="$HOME/profile" /app
      fi
      sleep .1
    done
    exit 1
    ;;
esac
[[ $# == 4 && $2 =~ ^[a-f0-9]{40}$ && $3 =~ ^[a-f0-9]{64}$ ]] || {
  printf 'Usage: %s STAGE SOURCE_SHA MANIFEST_SHA REVIEWED_IP\n' "$0" >&2; exit 2;
}
# Only a disposable single-ID namespace can set policy; never touch the host firewall.
awk 'NR != 1 || $3 != 1 {exit 1} END {if (NR != 1) exit 1}' /proc/self/uid_map
default4=$(ip route show default)
default6=$(ip -6 route show default)
[[ -z $default4 && -z $default6 ]]
stage=$(realpath -e -- "$1")
[[ $(sha256sum "$stage/payload.manifest" | cut -d' ' -f1) == "$3" && $(<"$stage/SOURCE-SHA") == "$2" ]]
cmp -s "$0" "$stage/app/build/app-openai-launch.sh"
actual=$(python3 -I "$(dirname "$(realpath -e "$0")")/app-openai-manifest.py" "$stage")
[[ $actual == "$(<"$stage/payload.manifest")" && -x $stage/app/node_modules/electron/dist/electron ]]
env -i /usr/bin/node "$stage/app/build/app-openai-pin.js" "$4"
family=ip dest=$4
if [[ $4 == *:* ]]; then family=ip6 dest="[$4]"; fi
printf '%s\n' 'create table inet app_openai_relay' \
  "table inet app_openai_relay { chain output { type filter hook output priority 300; policy drop; $family daddr $4 tcp dport 443 accept;" '}' '}' | nft -f -
channel=$stage/app/build/app-openai-channel.py
base=(--ro-bind /usr /usr --symlink usr/lib /lib --symlink usr/lib /lib64 --symlink usr/bin /bin --proc /proc --dev /dev)
exec python3 -I "$channel" \
setpriv --pdeathsig TERM --no-new-privs bwrap --unshare-all --share-net --cap-drop ALL --die-with-parent --new-session --clearenv \
  "${base[@]}" --ro-bind "$channel" /channel.py --ro-bind /etc/ssl/certs/ca-certificates.crt /ca.pem \
  -- /usr/bin/python3 -I /channel.py relay "$dest" --app-command \
bwrap --unshare-all --uid 0 --gid 0 --cap-drop ALL --cap-add CAP_NET_ADMIN --cap-add CAP_SETFCAP --die-with-parent --new-session --clearenv \
  "${base[@]}" --tmpfs /etc --tmpfs /tmp --tmpfs /run --tmpfs /scratch \
  --ro-bind-try /etc/fonts /etc/fonts --ro-bind-try /etc/ld.so.cache /etc/ld.so.cache \
  --ro-bind "$stage/app" /app --chdir /app \
  --setenv PATH /usr/bin --setenv LANG C.UTF-8 --setenv HOME /scratch/home --setenv XDG_RUNTIME_DIR /scratch/run \
  --setenv DBUS_SYSTEM_BUS_ADDRESS unix:path=/scratch/no-bus --setenv ARCHOS_AI_PREVIEW 1 \
  --setenv ARCHOS_OPENAI_RELAY_PIN "$4" --setenv WLR_BACKENDS headless \
  --setenv WLR_RENDERER pixman --setenv WLR_LIBINPUT_NO_DEVICES 1 \
  -- /bin/bash /app/build/app-openai-launch.sh --isolate "$(readlink /proc/self/ns/net)" </dev/null
