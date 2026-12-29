#!/usr/bin/bash
# Private QA only: no package, desktop entry, host profile or host network.
set -euo pipefail
umask 077
v4=192.0.3.1 v6=2000::ad1
case ${1-} in
  --isolated)
    [[ $0 == /review/launcher && $2 != "$(readlink /proc/self/ns/net)" ]]
    [[ $(ip -o link show | wc -l) == 1 && -n $(ip -o link show lo) ]]
    rules=()
    if [[ ! -S /review/openai.sock ]]; then
      [[ -S /review/gateway.sock ]]
      rules=('ct state established accept' "ip daddr $v4 tcp dport 443 ct state new accept" "ip6 daddr $v6 tcp dport 443 ct state new accept")
    fi
    printf '%s\n' 'table inet qa { chain output { type filter hook output priority filter; policy drop;' "${rules[@]}" '}' '}' | nft -f -
    ip address add "$v4/32" dev lo
    ip -6 address add "$v6/128" nodad dev lo
    sysctl -qw net.ipv4.ip_unprivileged_port_start=443
    printf '%s api.openai.com\n' "$v4" "$v6" > /etc/hosts
    printf 'hosts: files\npasswd: files\ngroup: files\n' > /etc/nsswitch.conf
    printf 'qa:x:1000:1000:QA:/scratch/home:/bin/bash\n' > /etc/passwd
    printf 'qa:x:1000:\n' > /etc/group
    dbus-uuidgen --ensure=/etc/machine-id
    exec bwrap --unshare-user --uid 1000 --gid 1000 --unshare-pid --cap-drop ALL --die-with-parent \
      --bind / / --proc /proc --dev /dev --tmpfs /dev/shm -- /bin/bash /review/launcher --run
    ;;
  --run)
    mkdir -m 700 -p "$HOME" "$XDG_RUNTIME_DIR" /stage/home/profile
    listeners=() expected=0
    if [[ ! -S /review/openai.sock ]]; then
      socat "TCP4-LISTEN:443,bind=$v4,reuseaddr,fork,max-children=8" UNIX-CONNECT:/review/gateway.sock & listeners+=("$!")
      socat "TCP6-LISTEN:443,bind=[$v6],ipv6only=1,reuseaddr,fork,max-children=8" UNIX-CONNECT:/review/gateway.sock & listeners+=("$!")
      expected=2
    fi
    sway --unsupported-gpu -c /dev/null >/scratch/sway.log 2>&1 & display=$!
    shopt -s nullglob
    for _ in {1..100}; do
      kill -0 "${listeners[@]}" "$display"
      wayland=("$XDG_RUNTIME_DIR"/wayland-[0-9])
      if [[ ${#wayland[@]} == 1 && -S ${wayland[0]} && $(ss -Hlt 'sport = :443' | wc -l) == "$expected" ]]; then
        export WAYLAND_DISPLAY=${wayland[0]##*/}
        exec dbus-run-session -- /stage/launch
      fi
      sleep .1
    done
    exit 1
    ;;
esac
[[ $# == 5 && $2 =~ ^[a-f0-9]{40}$ && $3 =~ ^[a-f0-9]{64}$ ]] || {
  printf 'Usage: %s STAGE SOURCE_SHA REVIEW_MANIFEST_SHA GATEWAY_SOCKET GATEWAY_CERT\n' "$0" >&2; exit 2;
}
stage=$(realpath -e -- "$1") short=${2:0:8} socket=$(realpath -es -- "$4")
version="$stage/versions/$short"
[[ -S $socket && ! -L $socket && -O $socket && $(stat -c %a "$(dirname "$socket")") == 700 ]]
if [[ $5 == --slot ]]; then
  mounts=(--ro-bind "$socket" /review/openai.sock)
else
  cert=$(realpath -e -- "$5")
  [[ -f $cert ]]
  mounts=(--ro-bind "$socket" /review/gateway.sock --ro-bind "$cert" /etc/ssl/certs/ca-certificates.crt)
fi
[[ $(sha256sum "$stage/REVIEW.sha256" | cut -d' ' -f1) == "$3" && $(realpath -e "$version") == "$version" ]]
(cd "$stage"; sha256sum --strict -c REVIEW.sha256)
[[ $(<"$version/SOURCE-SHA") == "$2" ]]
actual=$(/usr/bin/python3 -I "$stage/manifest.py" "$version" | LC_ALL=C sort)
[[ $actual == "$(LC_ALL=C sort "$version/payload.manifest")" ]]
exec bwrap --unshare-all --uid 0 --gid 0 --cap-drop ALL --cap-add CAP_NET_ADMIN --cap-add CAP_SETFCAP --die-with-parent --new-session --clearenv \
  --ro-bind /usr /usr --symlink usr/lib /lib --symlink usr/lib /lib64 --symlink usr/bin /bin \
  --ro-bind-try /etc/fonts /etc/fonts --ro-bind-try /etc/ld.so.cache /etc/ld.so.cache \
  --dev /dev --tmpfs /dev/shm --proc /proc --tmpfs /tmp --tmpfs /run --tmpfs /scratch --tmpfs /stage \
  --ro-bind "$(realpath -e "$0")" /review/launcher "${mounts[@]}" --ro-bind "$stage/launch" /stage/launch \
  --ro-bind "$version" "/stage/versions/$short" --ro-bind "$version/modules" "/stage/versions/$short/app/node_modules" \
  --symlink "versions/$short" /stage/current --chdir /stage \
  --setenv PATH /usr/bin --setenv LANG C.UTF-8 --setenv HOME /scratch/home --setenv XDG_RUNTIME_DIR /scratch/run \
  --setenv DBUS_SYSTEM_BUS_ADDRESS unix:path=/scratch/no-bus --setenv WLR_BACKENDS headless \
  --setenv WLR_RENDERER pixman --setenv WLR_LIBINPUT_NO_DEVICES 1 \
  -- /bin/bash /review/launcher --isolated "$(readlink /proc/self/ns/net)"
