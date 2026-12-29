#!/usr/bin/bash
# Private QA only: no package, desktop entry, host profile or host network.
set -euo pipefail
umask 077
case ${1-} in
  --isolated)
    [[ $0 == /review/launcher && $2 != "$(readlink /proc/self/ns/net)" ]]
    [[ $(ip -o link show | wc -l) == 1 && -n $(ip -o link show lo) ]]
    [[ -S /review/openai.sock ]]
    printf '%s\n' 'table inet qa { chain output { type filter hook output priority filter; policy drop;' '}' '}' | nft -f -
    printf 'hosts: files\npasswd: files\ngroup: files\n' > /etc/nsswitch.conf
    printf 'qa:x:1000:1000:QA:/scratch/home:/bin/bash\n' > /etc/passwd
    printf 'qa:x:1000:\n' > /etc/group
    dbus-uuidgen --ensure=/etc/machine-id
    exec bwrap --unshare-user --uid 1000 --gid 1000 --unshare-pid --cap-drop ALL --die-with-parent \
      --bind / / --proc /proc --dev /dev --tmpfs /dev/shm -- /bin/bash /review/launcher --run
    ;;
  --run)
    mkdir -m 700 -p "$HOME" "$XDG_RUNTIME_DIR" /stage/home/profile
    sway --unsupported-gpu -c /dev/null >/scratch/sway.log 2>&1 & display=$!
    shopt -s nullglob
    for _ in {1..100}; do
      kill -0 "$display"
      wayland=("$XDG_RUNTIME_DIR"/wayland-[0-9])
      if [[ ${#wayland[@]} == 1 && -S ${wayland[0]} && -S /review/openai.sock && -z $(ss -Hlt) ]]; then
        export WAYLAND_DISPLAY=${wayland[0]##*/}
        exec dbus-run-session -- /stage/launch
      fi
      sleep .1
    done
    exit 1
    ;;
esac
[[ $# == 5 && $2 =~ ^[a-f0-9]{40}$ && $3 =~ ^[a-f0-9]{64}$ && $5 == --slot ]] || {
  printf 'Usage: %s STAGE SOURCE_SHA REVIEW_MANIFEST_SHA REVIEWED_IP --slot\n' "$0" >&2; exit 2;
}
stage=$(realpath -e -- "$1") short=${2:0:8}
version="$stage/versions/$short"
[[ $(sha256sum "$stage/REVIEW.sha256" | cut -d' ' -f1) == "$3" && $(realpath -e "$version") == "$version" ]]
(cd "$stage"; sha256sum --strict -c REVIEW.sha256)
[[ $(<"$version/SOURCE-SHA") == "$2" ]]
actual=$(/usr/bin/python3 -I "$stage/manifest.py" "$version" | LC_ALL=C sort)
[[ $actual == "$(LC_ALL=C sort "$version/payload.manifest")" ]]
[[ $4 =~ ^[a-fA-F0-9.:]+$ && ${DBUS_SESSION_BUS_ADDRESS:-} == unix:path=/* ]]
dir=$(mktemp -d /tmp/qa-openai.XXXXXXXX)
mkdir "$dir/out"
env -i PATH=/usr/bin DBUS_SESSION_BUS_ADDRESS="$DBUS_SESSION_BUS_ADDRESS" /usr/bin/unshare -Ucn setpriv --pdeathsig TERM --no-new-privs /usr/bin/node \
  "$version/app/build/qa-openai-owner.js" "$dir" "$4" "$3" <&0 & owner=$!
unset DBUS_SESSION_BUS_ADDRESS
cleanup() {
  kill "$owner" ${relay:-} 2>/dev/null || :
  wait "$owner" ${relay:-} 2>/dev/null || :
  rm -f -- "$dir/qa/slot" "$dir/out/egress.sock"
  rmdir -- "$dir/qa" "$dir/out" "$dir" 2>/dev/null || :
}
trap cleanup EXIT
# Only a validated, independently approved pin can open the fixed byte relay.
for _ in {1..1200}; do [[ -d $dir/qa ]] && break; kill -0 "$owner"; sleep .05; done
[[ -d $dir/qa ]]
dest="TCP4:$4:443"
if [[ $4 == *:* ]]; then dest="TCP6:[$4]:443"; fi
env -i /usr/bin/setpriv --pdeathsig TERM --no-new-privs /usr/bin/socat "UNIX-LISTEN:$dir/out/egress.sock,fork,max-children=4" "$dest" </dev/null & relay=$!
for _ in {1..100}; do [[ -S $dir/qa/slot && -S $dir/out/egress.sock ]] && break; kill -0 "$owner"; kill -0 "$relay"; sleep .05; done
[[ -S $dir/qa/slot && -S $dir/out/egress.sock ]]
exec </dev/null >/dev/null 2>&1
bwrap --unshare-all --uid 0 --gid 0 --cap-drop ALL --cap-add CAP_NET_ADMIN --cap-add CAP_SETFCAP --die-with-parent --new-session --clearenv \
  --ro-bind /usr /usr --symlink usr/lib /lib --symlink usr/lib /lib64 --symlink usr/bin /bin \
  --dir /etc --ro-bind-try /etc/fonts /etc/fonts --ro-bind-try /etc/ld.so.cache /etc/ld.so.cache \
  --dev /dev --tmpfs /dev/shm --proc /proc --tmpfs /tmp --tmpfs /run --tmpfs /scratch --tmpfs /stage \
  --ro-bind "$(realpath -e "$0")" /review/launcher --ro-bind "$dir/qa/slot" /review/openai.sock --ro-bind "$stage/launch" /stage/launch \
  --ro-bind "$version" "/stage/versions/$short" --ro-bind "$version/modules" "/stage/versions/$short/app/node_modules" \
  --symlink "versions/$short" /stage/current --chdir /stage \
  --setenv PATH /usr/bin --setenv LANG C.UTF-8 --setenv HOME /scratch/home --setenv XDG_RUNTIME_DIR /scratch/run \
  --setenv DBUS_SYSTEM_BUS_ADDRESS unix:path=/scratch/no-bus --setenv WLR_BACKENDS headless \
  --setenv WLR_RENDERER pixman --setenv WLR_LIBINPUT_NO_DEVICES 1 \
  -- /bin/bash /review/launcher --isolated "$(readlink /proc/self/ns/net)"
