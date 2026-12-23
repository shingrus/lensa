#!/usr/bin/env bash
# Tests infra/lensa-update without root or network: stubbed systemctl, nginx and pg_isready, fake
# binaries, and a local HTTP server that is both the GitHub release and the ping service.
# Also covers the settings: with no DOMAIN or with port 465 nothing is installed or marked; an empty
# SMTP_URL installs normally.
# Needs Linux (flock, mv -T), bash, curl, jq, python3; ports 8080 and 8081 must be free.
# shellcheck disable=SC2015,SC2016 # "cond && ok || bad" is deliberate
set -uo pipefail

UPDATER="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/lensa-update"
T="$(mktemp -d)" || exit 1
export T
failures=0
HTTP_PID=""

kill_instances() {
    local f
    for f in "${T:?}"/sys/pid.*; do
        [[ -f "$f" ]] && kill "$(cat "$f")" 2>/dev/null
    done
}

cleanup() {
    kill_instances
    [[ -n "$HTTP_PID" ]] && kill "$HTTP_PID" 2>/dev/null
    rm -rf "${T:?}"
}
trap cleanup EXIT

mkdir -p "$T/release" "$T/stubs"

cat >"$T/http.py" <<'PY'
import http.server, os, sys, time
root = sys.argv[1]
class H(http.server.SimpleHTTPRequestHandler):
    def __init__(s, *a): super().__init__(*a, directory=root)
    def do_GET(s):
        with open(os.environ["T"] + "/requests", "a") as f: f.write(s.path + "\n")
        if s.path.startswith("/hc/"):
            s.send_response(200); s.end_headers(); return
        super().do_GET()
    def do_POST(s):
        body = s.rfile.read(int(s.headers.get("Content-Length", 0))).decode()
        with open(os.environ["T"] + "/posts", "a") as f:
            f.write("|".join([s.path, s.headers.get("Title", ""), s.headers.get("Tags", ""), body]) + "\n")
        # /slow/ answers late (after the updater's time limit), /redirect/ and /missing/ with non-2xx.
        if s.path.startswith("/slow/"): time.sleep(3)
        try:
            s.send_response({"/redirect/": 302, "/missing/": 404}.get(s.path[:s.path.find("/", 1) + 1], 200))
            s.end_headers()
        except OSError:
            pass
    def log_message(s, *a): pass
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
with open(os.environ["T"] + "/port.tmp", "w") as f: f.write(str(srv.server_port))
os.rename(os.environ["T"] + "/port.tmp", os.environ["T"] + "/port")
srv.serve_forever()
PY

# The "server" the fake binaries run.
cat >"$T/health.py" <<'PY'
import http.server, json, os, sys
host, port = os.environ["LISTEN"].split(":")
body = json.dumps({"ok": sys.argv[2] == "true", "version": sys.argv[1]}).encode()
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(s):
        s.send_response(200 if s.path == "/health" else 404); s.end_headers(); s.wfile.write(body)
    def log_message(s, *a): pass
http.server.ThreadingHTTPServer((host, int(port)), H).serve_forever()
PY

python3 -I "$T/http.py" "$T/release" &
HTTP_PID=$!
for _ in $(seq 100); do [[ -s "$T/port" ]] && break; sleep 0.1; done
[[ -s "$T/port" ]] || { echo "the test HTTP server did not start" >&2; exit 1; }
URL="http://127.0.0.1:$(cat "$T/port")"

cat >"$T/stubs/systemctl" <<'STUB'
#!/usr/bin/env bash
S="${T:?}/sys"
echo "$*" >>"$S/calls"
cmd=$1
shift
unit="${!#}"
if [[ "$unit" == postgresql@16-main.service ]]; then
    cat "$S/pg_started" 2>/dev/null || echo 1000
    exit 0
fi
port="${unit#lensa@}"
# A killed, unreaped process is not alive: kill -0 alone would still succeed.
alive() {
    local pid
    pid="$(cat "$S/pid.$port" 2>/dev/null)" || return 1
    [[ -n "$pid" && -r "/proc/$pid/stat" ]] && [[ "$(awk '{print $3}' "/proc/$pid/stat")" != Z ]]
}
stop() {
    if alive; then
        kill "$(cat "$S/pid.$port")"
        while alive; do sleep 0.05; done
    fi
    rm -f "${S:?}/pid.$port"
}
start() {
    alive && return 0
    # 9>&-: the instance must not inherit the updater's lock.
    LISTEN="127.0.0.1:$port" "$T/opt/slot-$port/lensa" serve >>"$S/server.log" 2>&1 </dev/null 9>&- &
    echo $! >"$S/pid.$port"
}
case "$cmd" in
start) start ;;
restart) stop; start ;;
stop) stop ;;
is-active) [[ "$unit" == nginx ]] && exit 0; alive ;;
is-enabled) [[ -e "$S/enabled.$port" ]] ;;
enable) [[ ! -e "$S/enable_fails" ]] && : >"$S/enabled.$port" ;;
disable) rm -f "${S:?}/enabled.$port" ;;
reset-failed) rm -f "${S:?}/nrestarts.$port" ;;
show) cat "$S/nrestarts.$port" 2>/dev/null || echo 0 ;;
reload) ;;
esac
STUB
cat >"$T/stubs/nginx" <<'STUB'
#!/usr/bin/env bash
[[ ! -e "$T/sys/nginx_bad" ]]
STUB
cat >"$T/stubs/pg_isready" <<'STUB'
#!/usr/bin/env bash
[[ ! -e "$T/sys/pg_down" ]]
STUB
# mv wrapper: signals the updater right after it has moved the live link.
cat >"$T/stubs/mv" <<'STUB'
#!/usr/bin/env bash
/usr/bin/mv "$@" || exit
if [[ -e "$T/sys/signal_after_link" && "${!#}" == "$T/nginx/live.conf" ]]; then
    sig="$(cat "$T/sys/signal_after_link")"
    rm -f "${T:?}/sys/signal_after_link"
    kill -"$sig" "$PPID"
fi
STUB
# curl wrapper: records the arguments, which any user could read in the process list.
cat >"$T/stubs/curl" <<STUB
#!/usr/bin/env bash
echo "\$*" >>"\$T/sys/curl_args"
exec $(command -v curl) "\$@"
STUB
# rm wrapper: fails for the one path named in sys/rm_fails.
cat >"$T/stubs/rm" <<'STUB'
#!/usr/bin/env bash
if [[ -e "$T/sys/rm_fails" && "${!#}" == "$(cat "$T/sys/rm_fails")" ]]; then exit 1; fi
exec /usr/bin/rm "$@"
STUB
chmod +x "$T/stubs/"*

# publish VERSION MODE: a fake binary as the release asset, with its checksum.
# MODE: good | noversion | unhealthy | unhealthy_pgdown | unhealthy_pgrestart | crash
publish() {
    cat >"$T/release/lensa-linux-amd64" <<BIN
#!/usr/bin/env bash
# build $1 $2
if [[ "\$1" == -version ]]; then
    env >"$T/version-env"
    [[ ! -e /proc/\$\$/fd/9 ]] || echo lock >>"$T/version-env"
    [[ $2 != noversion ]] || exit 1
    echo "$1"
    exit 0
fi
case $2 in
good) exec python3 -I "$T/health.py" "$1" true ;;
unhealthy) exec python3 -I "$T/health.py" "$1" false ;;
unhealthy_pgdown) : >"$T/sys/pg_down"; exec python3 -I "$T/health.py" "$1" false ;;
unhealthy_pgrestart) echo 2000 >"$T/sys/pg_started"; exec python3 -I "$T/health.py" "$1" false ;;
crash) echo 3 >"$T/sys/nrestarts.\${LISTEN##*:}" ;;
esac
BIN
    (cd "$T/release" && sha256sum lensa-linux-amd64 >lensa-linux-amd64.sha256)
}

fresh() {
    kill_instances
    sleep 0.3 # the ports must be free again
    rm -rf "${T:?}/sys" "${T:?}/opt" "${T:?}/state" "${T:?}/nginx" "${T:?}/release"
    rm -f "${T:?}/requests" "${T:?}/version-env" "${T:?}/output.all"
    mkdir -p "$T/sys" "$T/opt" "$T/state" "$T/nginx/upstreams" "$T/release"
    : >"$T/requests"
    : >"$T/nginx/upstreams/upstream-8080.conf"
    : >"$T/nginx/upstreams/upstream-8081.conf"
    ln -s "$T/nginx/upstreams/upstream-8080.conf" "$T/nginx/live.conf"
    DOMAIN=lensa.example.test
    SMTP_URL=smtp://user:SMTPSECRET@mail.example.test:587
    HEALTH_WAIT=4
    DRAIN=0
    PING="$URL/hc/PINGSECRET"
    NTFY="$URL/ntfy/TOPICSECRET"
    NOTIFY_TIMEOUT=10
}

# run: one updater run; sets rc and OUT.
run() {
    : >"$T/requests"
    : >"$T/posts"
    OUT="$(env -i PATH="$T/stubs:$PATH" T="$T" \
        DOMAIN="$DOMAIN" SMTP_URL="$SMTP_URL" HC_PING_URL="$PING" NTFY_URL="$NTFY" NOTIFY_TIMEOUT="$NOTIFY_TIMEOUT" \
        BASE_URL="$URL" INSTALL_DIR="$T/opt" STATE_DIR="$T/state" LOCK_FILE="$T/lock" \
        LIVE_LINK="$T/nginx/live.conf" UPSTREAM_DIR="$T/nginx/upstreams" \
        SYSTEMCTL="$T/stubs/systemctl" NGINX="$T/stubs/nginx" PG_ISREADY="$T/stubs/pg_isready" \
        SERVICE_RUNNER="" HEALTH_WAIT="$HEALTH_WAIT" DRAIN="$DRAIN" \
        bash "$UPDATER" 2>&1)"
    rc=$?
    printf '%s\n' "$OUT" >>"$T/output.all"
}

case_name=""
t() { case_name="$1"; echo "- $1"; }
bad() {
    echo "  FAIL ($case_name): $1"
    printf '%s\n' "${OUT:-}" | sed 's/^/    | /'
    failures=$((failures + 1))
}
check() { # check DESCRIPTION COMMAND...
    local d=$1
    shift
    "$@" >/dev/null 2>&1 || bad "$d"
}
live() { readlink "$T/nginx/live.conf" | sed -n 's/.*upstream-\([0-9]*\)\.conf$/\1/p'; }
live_is() { [[ "$(live)" == "$1" ]]; }
serves() {
    local i
    for ((i = 0; i < 20; i++)); do
        [[ "$(curl -fsS -m 2 "http://127.0.0.1:$1/health" 2>/dev/null | jq -r .version)" == "$2" ]] && return 0
        sleep 0.1
    done
    return 1
}
down() { ! curl -fsS -m 1 "http://127.0.0.1:$1/health" >/dev/null 2>&1; }
marked() { [[ -s "$T/state/bad.sha256" ]]; }
not() { ! "$@"; }
pinged_fail() { grep -qx '/hc/PINGSECRET/fail' "$T/requests"; }
pinged_ok() { grep -qx '/hc/PINGSECRET' "$T/requests"; }
downloaded() { grep -qx '/lensa-linux-amd64' "$T/requests"; }
secrets_hidden() { ! grep -qE 'PINGSECRET|SMTPSECRET|TOPICSECRET' "$T/output.all"; }
# pushed TAG MESSAGE: the run sent exactly this one push.
pushed() { [[ "$(cat "$T/posts")" == "/ntfy/TOPICSECRET|Lensa|$1|$2" ]]; }
quiet() { [[ ! -s "$T/posts" ]]; }
FAILED="New version failed its check and was not installed; the old one keeps running:"
NO_OLD="New version failed its check and was not installed; no old version is running:"
posts() { wc -l <"$T/posts"; }
warned() { grep -q "warning: notification failed" <<<"$OUT"; }

# A good v1 as the starting point of most cases.
installed_v1() {
    fresh
    publish v1 good
    run
    [[ $rc == 0 && "$(live)" == 8081 ]] || bad "setup: v1 did not install"
}
# untouched: v1 still serves on 8081, nginx points at it, the idle instance is stopped.
untouched() {
    check "live link unchanged" live_is 8081
    check "v1 still serves" serves 8081 v1
    check "idle instance stopped" down 8080
    check "no idle slot left" test ! -e "$T/opt/slot-8080"
    check "secrets hidden" secrets_hidden
}

t "good first install"
installed_v1
check "serves v1" serves 8081 v1
check "enabled" test -e "$T/sys/enabled.8081"
check "recorded" test -s "$T/state/installed.sha256"
check "success ping" pinged_ok
check "one push with the version" pushed rocket "New version is live: v1"
check "topic not in curl's arguments" not grep -q TOPICSECRET "$T/sys/curl_args"
check "-version ran" test -s "$T/version-env"
check "-version got none of the settings" not grep -qE 'SMTP|HC_PING|NTFY|TOPICSECRET|DOMAIN' "$T/version-env"
check "secrets hidden" secrets_hidden
check "ping URL not in curl's arguments" not grep -q PINGSECRET "$T/sys/curl_args"
check "-version did not get the lock" not grep -qx lock "$T/version-env"
check "lock file is 0600" test "$(stat -c %a "$T/lock")" = 600
chmod 0644 "$T/lock"
run
check "an old lock file is tightened" test "$(stat -c %a "$T/lock")" = 600

t "second build switches ports"
publish v2 good
run
check "exit 0" test "$rc" = 0
check "live is 8080" live_is 8080
check "serves v2" serves 8080 v2
check "old instance stopped" down 8081
check "new enabled" test -e "$T/sys/enabled.8080"
check "old disabled" test ! -e "$T/sys/enabled.8081"
check "one push" pushed rocket "New version is live: v2"

t "same build is a no-op"
: >"$T/sys/calls"
run
check "exit 0" test "$rc" = 0
check "no download" not downloaded
check "no push" quiet
check "no restart" not grep -q restart "$T/sys/calls"

t "no release"
installed_v1
rm -f "${T:?}/release/lensa-linux-amd64" "${T:?}/release/lensa-linux-amd64.sha256"
run
check "exit 0" test "$rc" = 0
check "no ping" not grep -q /hc/ "$T/requests"
untouched

t "bad checksum"
installed_v1
publish v2 good
echo "# more" >>"$T/release/lensa-linux-amd64"
run
check "exit 0" test "$rc" = 0
check "not marked" not marked
check "no ping" not grep -q /hc/ "$T/requests"
untouched
echo nonsense >"$T/release/lensa-linux-amd64.sha256"
run
check "invalid checksum exits 0" test "$rc" = 0
check "invalid checksum: no download" not downloaded

t "-version fails"
installed_v1
publish v2 noversion
run
check "exit 1" test "$rc" = 1
check "marked" marked
check "fail ping" pinged_fail
check "one push with the hash" pushed warning "$FAILED $(cut -c1-12 "$T/state/bad.sha256")"
check "topic not in curl's arguments" not grep -q TOPICSECRET "$T/sys/curl_args"
untouched
run
check "next run: no push" quiet

t "failed health check"
installed_v1
publish v2 unhealthy
run
check "exit 1" test "$rc" = 1
check "marked" marked
check "fail ping" pinged_fail
check "one push with the version" pushed warning "$FAILED v2"
untouched
run
check "not retried: no push" quiet
check "not retried: exit 0" test "$rc" = 0
check "not retried: no download" not downloaded
check "not retried: fail ping" pinged_fail
publish v3 good
run
check "a later good build installs" serves 8080 v3
check "mark cleared" not marked

t "Postgres down before the build"
installed_v1
publish v2 good
: >"$T/sys/pg_down"
run
check "exit 1" test "$rc" = 1
check "not marked" not marked
check "no download" not downloaded
check "fail ping" pinged_fail
check "no push" quiet
untouched

t "health failure while Postgres goes down"
installed_v1
publish v2 unhealthy_pgdown
run
check "exit 1" test "$rc" = 1
check "not marked" not marked
check "fail ping" pinged_fail
check "no push" quiet
untouched

t "crash loop fails early"
installed_v1
publish v2 crash
HEALTH_WAIT=60
start=$SECONDS
run
check "gave up early" test $((SECONDS - start)) -lt 20
check "exit 1" test "$rc" = 1
check "marked" marked
untouched

t "nginx -t failure"
installed_v1
publish v2 good
: >"$T/sys/nginx_bad"
run
check "exit 1" test "$rc" = 1
check "not marked" not marked
check "fail ping" pinged_fail
check "link restored" live_is 8081
check "v1 still serves" serves 8081 v1
check "idle stopped" down 8080
check "no push" quiet
rm -f "${T:?}/sys/nginx_bad"
run
check "retried later" serves 8080 v2

t "state lost after a switch (killed before enable and stop)"
installed_v1
publish v2 good
run
# What a run killed right after the link switch leaves behind.
rm -f "${T:?}/state/installed.sha256" "${T:?}/sys/enabled.8080"
: >"$T/sys/enabled.8081"
"$T/stubs/systemctl" start lensa@8081
check "old instance running again" serves 8081 v1
: >"$T/sys/calls"
run
check "exit 0" test "$rc" = 0
check "live stays 8080" live_is 8080
check "serves v2" serves 8080 v2
check "live enabled" test -e "$T/sys/enabled.8080"
check "idle disabled" test ! -e "$T/sys/enabled.8081"
check "idle stopped" down 8081
check "nginx reloaded" grep -qx 'reload nginx' "$T/sys/calls"
check "recorded" test -s "$T/state/installed.sha256"
check "one push" pushed rocket "New version is live: v2"

t "empty DOMAIN does nothing"
fresh
publish v1 good
DOMAIN=""
run
check "exit 0" test "$rc" = 0
check "nothing requested" test ! -s "$T/requests"
check "not marked" not marked
check "secrets hidden" secrets_hidden

t "empty SMTP_URL installs normally"
fresh
publish v1 good
SMTP_URL=""
run
check "exit 0" test "$rc" = 0
check "serves v1" serves 8081 v1
check "live is 8081" live_is 8081
check "recorded" test -s "$T/state/installed.sha256"
check "success ping" pinged_ok
check "secrets hidden" secrets_hidden

t "SMTP_URL on port 465"
for url in smtp://user:SMTPSECRET@mail.example.test:465 smtp://mail.example.test:465/; do
    fresh
    publish v1 good
    SMTP_URL=$url
    run
    check "exit 0" test "$rc" = 0
    check "nothing requested" test ! -s "$T/requests"
    check "not marked" not marked
    check "says which port to use" grep -q 587 <<<"$OUT"
    check "secrets hidden" secrets_hidden
done

t "ping failure does not show the URL"
fresh
publish v1 unhealthy
PING=http://127.0.0.1:1/hc/PINGSECRET
run
check "warned" grep -q "health ping failed" <<<"$OUT"
check "secrets hidden" secrets_hidden

t "bad first install says no old version is running"
fresh
publish v1 unhealthy
run
check "one push" pushed warning "$NO_OLD v1"

t "bad build while the old instance is disabled and stopped"
installed_v1
"$T/stubs/systemctl" disable lensa@8081
"$T/stubs/systemctl" stop lensa@8081
publish v2 unhealthy
run
check "exit 1" test "$rc" = 1
check "still stopped" down 8081
check "one push" pushed warning "$NO_OLD v2"

t "empty NTFY_URL sends nothing"
fresh
publish v1 good
NTFY=""
run
check "exit 0" test "$rc" = 0
check "no push" quiet
check "no warning" not grep -q "notification failed" <<<"$OUT"
publish v2 unhealthy
run
check "bad build: no push" quiet

t "unreachable ntfy does not change the result"
fresh
publish v1 good
NTFY=http://127.0.0.1:1/TOPICSECRET
run
check "exit 0" test "$rc" = 0
check "installed" serves 8081 v1
check "recorded" test -s "$T/state/installed.sha256"
check "warned" warned
check "secrets hidden" secrets_hidden

t "slow ntfy gets exactly one post"
fresh
publish v1 good
NTFY="$URL/slow/TOPICSECRET"
NOTIFY_TIMEOUT=1
run
check "exit 0" test "$rc" = 0
check "one post" test "$(posts)" = 1
check "warned" warned
check "secrets hidden" secrets_hidden

t "a redirect or an error status is a failure"
for path in redirect missing; do
    fresh
    publish v1 good
    NTFY="$URL/$path/TOPICSECRET"
    run
    check "$path: exit 0" test "$rc" = 0
    check "$path: one post" test "$(posts)" = 1
    check "$path: warned" warned
    check "$path: secrets hidden" secrets_hidden
done

t "NTFY_URL without https:// sends nothing"
for url in "${URL/127.0.0.1/localhost}/ntfy/TOPICSECRET" ntfy.sh/TOPICSECRET; do
    fresh
    publish v1 good
    NTFY=$url
    run
    check "exit 0" test "$rc" = 0
    check "no push" quiet
    check "warned" warned
    check "secrets hidden" secrets_hidden
done

# term_during_push: TERM the updater while the server is still holding its push.
term_during_push() {
    NTFY="$URL/slow/TOPICSECRET"
    : >"$T/posts"
    (
        for ((i = 0; i < 200; i++)); do
            [[ -s "$T/posts" ]] && break
            sleep 0.1
        done
        pkill -TERM -f "^bash $UPDATER"
    ) &
    run
    check "stopped with 143" test "$rc" = 143
    check "no unexpected failure" not grep -q "unexpected failure" <<<"$OUT"
}

t "TERM during the success push"
fresh
publish v1 good
term_during_push
check "no fail ping" not pinged_fail
check "recorded" test -s "$T/state/installed.sha256"

t "TERM during the failure push"
installed_v1
publish v2 unhealthy
term_during_push
check "one fail ping" test "$(grep -c '/fail$' "$T/requests")" = 1
untouched

t "a failing cleanup of old releases only warns"
installed_v1
publish v2 good
run
publish v3 good
run
mkdir "$T/opt/releases/old"
touch -d 2000-01-01 "$T/opt/releases/old"
echo "$T/opt/releases/old" >"$T/sys/rm_fails"
publish v4 good
run
check "exit 0" test "$rc" = 0
check "warned" grep -q "could not remove the old release old" <<<"$OUT"
check "success ping" pinged_ok
check "one push" pushed rocket "New version is live: v4"

t "killed during the health check"
installed_v1
publish v2 unhealthy
HEALTH_WAIT=30
(sleep 2 && pkill -TERM -f "^bash $UPDATER") &
run
check "stopped with 143" test "$rc" = 143
check "not marked" not marked
untouched

# A run that died after the switch: v2 keeps serving, and the next run finishes the job.
committed() {
    check "not marked" not marked
    check "live stays on the new port" live_is 8080
    check "new instance keeps serving" serves 8080 v2
}
finished_by_next_run() {
    run
    check "next run: exit 0" test "$rc" = 0
    check "next run: live is 8080" live_is 8080
    check "next run: serves v2" serves 8080 v2
    check "next run: new enabled" test -e "$T/sys/enabled.8080"
    check "next run: old disabled" test ! -e "$T/sys/enabled.8081"
    check "next run: old stopped" down 8081
    : >"$T/sys/calls"
    run
    check "then a no-op" not downloaded
}

t "killed during the drain"
installed_v1
publish v2 good
DRAIN=3
: >"$T/sys/calls"
# The signal arrives once the old instance is disabled, that is in the drain.
(
    for ((i = 0; i < 100; i++)); do
        grep -qx 'disable lensa@8081' "$T/sys/calls" && break
        sleep 0.1
    done
    pkill -TERM -f "^bash $UPDATER"
) &
run
check "stopped with 143" test "$rc" = 143
committed
DRAIN=0
finished_by_next_run

t "state write fails after the switch"
installed_v1
publish v2 good
# A directory in the way fails the write, also for root (like a full disk).
mkdir "$T/state/installed.sha256.tmp"
run
check "nonzero exit" test "$rc" != 0
check "fail ping" pinged_fail
committed
check "not recorded: no push" quiet
rmdir "$T/state/installed.sha256.tmp"
finished_by_next_run

t "Postgres restarts during the health check"
installed_v1
publish v2 unhealthy_pgrestart
run
check "exit 1" test "$rc" = 1
check "not marked" not marked
check "fail ping" pinged_fail
check "no push" quiet
untouched

t "enable fails"
installed_v1
publish v2 good
: >"$T/sys/enable_fails"
run
check "exit 1" test "$rc" = 1
check "not marked" not marked
check "fail ping" pinged_fail
check "no push" quiet
untouched

t "TERM right after the link is moved"
installed_v1
publish v2 good
echo TERM >"$T/sys/signal_after_link"
run
check "stopped with 143" test "$rc" = 143
check "not marked" not marked
check "new instance not enabled" test ! -e "$T/sys/enabled.8080"
untouched
publish v3 unhealthy
run
check "bad build: exit 1" test "$rc" = 1
check "bad build: live link unchanged" live_is 8081
check "bad build: v1 still serves" serves 8081 v1

t "SIGKILL right after the switch, then a reboot"
installed_v1
publish v2 good
echo KILL >"$T/sys/signal_after_link"
run
check "killed" test "$rc" = 137
check "link on the new port" live_is 8080
check "linked instance is enabled" test -e "$T/sys/enabled.8080"
kill_instances
sleep 0.3
rm -f "${T:?}/release/lensa-linux-amd64.sha256"
run
check "next run: exit 0" test "$rc" = 0
check "the linked instance is started" serves 8080 v2

if ((failures)); then
    echo "$failures check(s) failed"
    exit 1
fi
echo "all updater tests passed"
