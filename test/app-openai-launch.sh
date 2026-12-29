#!/usr/bin/bash
set -euo pipefail
umask 077
if [[ ${1-} == peer ]]; then
  touch /tmp/peer-ready
  until ip link show right0 >/dev/null 2>&1; do sleep .05; done
  ip link set right0 up; ip addr add 192.0.3.1/24 dev right0; ip -6 addr add 2000::ad1/64 nodad dev right0
  ip neigh add 192.0.3.2 lladdr 02:00:00:00:00:01 nud permanent dev right0
  ip -6 neigh add 2000::ad2 lladdr 02:00:00:00:00:01 nud permanent dev right0
  sysctl -qw net.ipv4.ip_unprivileged_port_start=0
  exec socat "OPENSSL-LISTEN:443,cert=/tmp/mock.crt,key=/tmp/mock.key,verify=0,reuseaddr,fork,pf=ip$2,bind=$3" EXEC:/usr/bin/cat
fi
if [[ ${1-} != lab ]]; then
  root=$(realpath "$1")
  for pin in 192.0.3.1 2000::ad1; do
    bwrap --unshare-all --uid 0 --gid 0 --cap-drop ALL --cap-add CAP_NET_ADMIN --cap-add CAP_SETFCAP --die-with-parent --clearenv \
      --ro-bind /usr /usr --symlink usr/lib /lib --symlink usr/lib /lib64 --symlink usr/bin /bin \
      --dev /dev --proc /proc --tmpfs /tmp --tmpfs /run --tmpfs /etc \
      --ro-bind-try /etc/fonts /etc/fonts --ro-bind-try /etc/ld.so.cache /etc/ld.so.cache \
      --ro-bind "$root" /payload --ro-bind "$(realpath "$0")" /check.sh \
      --setenv PATH /usr/bin -- /bin/bash /check.sh lab "$pin" "$2" "$3"
  done
  exit
fi
pin=$2
launch=(/payload/app/build/app-openai-launch.sh /payload "$3")
reject() { if "$@"; then exit 1; fi; }
reject "${launch[@]}" "$(printf '%064d' 0)" "$pin"
reject "${launch[@]}" "$4" 127.0.0.1
reject unshare -Ur "${launch[@]}" "$4" "$pin"
[[ -z $(nft list tables) ]]
ip link add left0 address 02:00:00:00:00:01 type veth peer name right0 address 02:00:00:00:00:02
ip link set left0 up; ip addr add 192.0.3.2/24 dev left0; ip -6 addr add 2000::ad2/64 nodad dev left0
ip neigh add 192.0.3.1 lladdr 02:00:00:00:00:02 nud permanent dev left0
ip -6 neigh add 2000::ad1 lladdr 02:00:00:00:00:02 nud permanent dev left0
openssl req -config /dev/null -x509 -newkey rsa:2048 -noenc -subj /CN=api.openai.com \
  -addext subjectAltName=DNS:api.openai.com -days 1 -keyout /tmp/mock.key -out /tmp/mock.crt >/dev/null 2>&1
family=4 bind=$pin
if [[ $pin == *:* ]]; then family=6 bind="[$pin]"; fi
unshare -Urn bash /check.sh peer "$family" "$bind" </dev/null >/tmp/mock.log 2>&1 & mock=$!
until [[ -f /tmp/peer-ready ]]; do kill -0 "$mock"; sleep .05; done
ip link set right0 netns "$mock"
"${launch[@]}" "$4" "$pin" >/tmp/app.log 2>&1 & launcher=$!
trap 'rc=$?; if ((rc)); then printf "App and fixture diagnostics:\n"; cat /tmp/app.log /tmp/mock.log >&2; fi; kill "$launcher" "$mock" 2>/dev/null || :' EXIT
pid=
for _ in {1..150}; do
  for p in /proc/[0-9]*; do
    r=$p/root
    [[ $p/exe -ef /payload/app/node_modules/electron/dist/electron && $r/app/main.js -ef /payload/app/main.js ]] || continue
    args=$(tr '\0' ' ' <"$p/cmdline" 2>/dev/null) || continue
    [[ " $args " == *' --user-data-dir=/scratch/home/profile '* && " $args " != *' --type='* ]] || continue
    for s in "$r"/scratch/run/sway-ipc.*.sock; do
      [[ -S $s ]] && swaymsg -s "$s" -t get_tree -r | jq -e '..|objects|select((.name // "")|startswith("Archos DataLabs"))' >/dev/null && { pid=$p; break 3; }
    done
  done
  kill -0 "$launcher"; sleep .1
done
[[ -n $pid ]] || { printf 'FAIL exact Electron window not mapped\n' >&2; exit 1; }
r=$pid/root
[[ -S $r/run/out/egress.sock && ! -e $r/review/openai.sock && ! -e $r/run/dbus && ! -e $r/run/user && ! -e $r/home ]]
[[ $(awk '$5=="/app" {print $6}' "$pid/mountinfo") == ro,* ]]
[[ $(awk 'NR>2 {print $1}' "$pid/net/dev" | xargs) == lo: && -d $r/scratch/home/profile ]]
tr '\0' '\n' <"$pid/environ" | grep -Fx "ARCHOS_OPENAI_RELAY_PIN=$pin"
nft 'add table inet observe'
for priority in 299 301; do
  nft "add chain inet observe c$priority { type filter hook output priority $priority; }"
  nft "add rule inet observe c$priority meta l4proto { tcp, udp } counter"
done
for address in 192.0.3.1 '[2000::ad1]'; do
  timeout 1 socat - "TCP:$address:444" </dev/null >/dev/null 2>&1 || :
  printf 'refused\n' | timeout 1 socat - "UDP:$address:443" >/dev/null 2>&1 || :
done
other=192.0.3.1
if [[ $family == 4 ]]; then other='[2000::ad1]'; fi
timeout 1 socat - "TCP:$other:443" </dev/null >/dev/null 2>&1 || :
nft list chain inet observe c299 | grep -Eq 'counter packets [1-9]'
nft list chain inet observe c301 | grep -q 'counter packets 0 '
reject "${launch[@]}" "$4" "$pin"
reply=$({ printf 'offline relay fixture\n'; sleep 1; } | timeout 5 openssl s_client -quiet -unix "$r/run/out/egress.sock" \
  -servername api.openai.com -verify_hostname api.openai.com -verify_return_error -CAfile /tmp/mock.crt -no_ign_eof 2>/tmp/tls.log) || { cat /tmp/tls.log >&2; exit 1; }
[[ $reply == 'offline relay fixture' ]]
printf 'PASS %s: exact Electron mapped; private profile and relay; wrong ports, protocols and family denied; verified synthetic TLS\n' "$pin"
