#!/usr/bin/env bash
# Provision one Ubuntu 24.04 x86-64 VM to serve Lensa behind Cloudflare: Postgres with PostGIS,
# nginx, the server binary (from the GitHub release "server", two instances lensa@8080/@8081 that
# take turns), updater timers, firewall.
# Run from a git clone: cd lensa/infra && sudo ./init-lensa.sh
# Idempotent: rerun after `git pull` or after editing /etc/lensa/lensa.env; never overwrites an
# existing env file. It never creates the TLS certificate (a Cloudflare Origin certificate, by hand):
# until the settings and the certificate are complete everything else is installed, the nginx site
# stays disabled and the missing steps are printed.
#
# For tests only: LENSA_TEST_SKIP_ARCH=1.
set -euo pipefail

RUN_AS=lensa
OPT_DIR=/opt/lensa
BIN_DIR=$OPT_DIR/bin
VAR_DIR=/var/lib/lensa
STATE_DIR=$VAR_DIR/state
ETC_DIR=/etc/lensa
ENV_FILE=$ETC_DIR/lensa.env
TLS_DIR=$ETC_DIR/tls
CERT=$TLS_DIR/origin.pem
KEY=$TLS_DIR/origin.key
LOCK_FILE=/run/lensa-update.lock
NGINX_SITE=/etc/nginx/sites-available/lensa.conf
NGINX_LINK=/etc/nginx/sites-enabled/lensa.conf
NGINX_DENY=/etc/nginx/sites-available/default-deny.conf
NGINX_DENY_LINK=/etc/nginx/sites-enabled/default-deny.conf
# Upstream files live outside conf.d (it includes every *.conf); the link in conf.d is the live record.
UPSTREAM_DIR=/etc/nginx/lensa
LIVE_LINK=/etc/nginx/conf.d/lensa-live.conf
CF_CONF=/etc/nginx/conf.d/cloudflare-realip.conf
SCRIPTS=(lensa-update lensa-cf-ips lensa-seed)
UNITS=(
    lensa@.service
    lensa-update.service lensa-update.timer
    lensa-cf-ips.service lensa-cf-ips.timer
)
TIMERS=(lensa-update.timer lensa-cf-ips.timer)

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

log() {
    printf '%s %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*"
}

fail() {
    log "error: $*"
    exit 1
}

# env_value NAME: the value of the last NAME= line of the env file, read the way systemd reads it
# (one line). The file is never sourced: values such as MAIL_FROM contain spaces and <>.
env_value() {
    local line key val out="" rest c i
    while IFS= read -r line || [[ -n "$line" ]]; do
        line="${line%$'\r'}"
        line="${line#"${line%%[![:space:]]*}"}"
        [[ "$line" == [\#\;]* || "$line" != *=* ]] && continue
        key="${line%%=*}"
        key="${key%"${key##*[![:space:]]}"}"
        [[ "$key" == "$1" ]] || continue
        rest="${line#*=}"
        rest="${rest#"${rest%%[![:space:]]*}"}"
        val=""
        if [[ "$rest" == \'* ]]; then
            val="${rest:1}"
            val="${val%%\'*}"
        elif [[ "$rest" == \"* ]]; then
            for ((i = 1; i < ${#rest}; i++)); do
                c="${rest:i:1}"
                [[ "$c" == '"' ]] && break
                # Inside double quotes a backslash escapes only these; otherwise it stays.
                if [[ "$c" == \\ && "${rest:i+1:1}" == [\"\\\`\$] ]]; then
                    i=$((i + 1))
                    c="${rest:i:1}"
                fi
                val+="$c"
            done
        else
            rest="${rest%"${rest##*[![:space:]]}"}"
            for ((i = 0; i < ${#rest}; i++)); do
                c="${rest:i:1}"
                if [[ "$c" == \\ ]]; then
                    i=$((i + 1))
                    c="${rest:i:1}"
                fi
                val+="$c"
            done
        fi
        out="$val"
    done <"$ENV_FILE"
    printf '%s' "$out"
}

# set_link TARGET LINK: atomic (temporary link, then rename over it).
set_link() {
    ln -sfn "$1" "$2.tmp"
    mv -Tf "$2.tmp" "$2"
}

# install_if_changed SRC DEST MODE: copy only when the content differs, so mtimes mean "changed".
install_if_changed() {
    if ! cmp -s "$1" "$2"; then
        install -m "$3" -o root -g root "$1" "$2"
    else
        chmod "$3" "$2"
        chown root:root "$2"
    fi
}

live_port() {
    readlink "$LIVE_LINK" 2>/dev/null | sed -n 's/.*upstream-\(808[01]\)\.conf$/\1/p'
}

psql_su() {
    # cd: the postgres user may not be able to read the caller's directory.
    (cd / && runuser -u postgres -- psql -v ON_ERROR_STOP=1 -qtAX "$@")
}

has_pois_table() {
    [[ "$(psql_su -d lensa -c "SELECT to_regclass('public.pois') IS NOT NULL")" == t ]]
}

live_version() {
    timeout -k 5 10 setpriv --reuid="$RUN_AS" --regid="$RUN_AS" --clear-groups env -i PATH=/usr/bin:/bin \
        "$OPT_DIR/slot-$1/lensa" -version 2>/dev/null 9>&-
}

# lock_updater: waits for the updater's lock on fd 9. The file is 0600: whoever can open it can
# hold the lock and stop all updates.
lock_updater() {
    (umask 077 && : >>"$LOCK_FILE")
    chmod 0600 "$LOCK_FILE"
    exec 9>"$LOCK_FILE"
    flock -w 1200 9 || fail "an update has held $LOCK_FILE for 20 minutes; try again later"
}

# wait_health PORT VERSION: up to 300 s (migrations run before the server listens).
wait_health() {
    local end=$((SECONDS + 300)) body restarts
    while ((SECONDS < end)); do
        body="$(curl -fsS -m 2 "http://127.0.0.1:$1/health" 2>/dev/null || true)"
        if [[ -n "$body" ]] && jq -e --arg v "$2" '.ok == true and .version == $v' >/dev/null 2>&1 <<<"$body"; then
            return 0
        fi
        restarts="$(systemctl show -p NRestarts --value "lensa@$1" 2>/dev/null || true)"
        [[ "$restarts" =~ ^[0-9]+$ ]] && ((restarts >= 3)) && return 1
        sleep 1
    done
    return 1
}

[[ "${EUID}" -eq 0 ]] || fail "run this script as root"
command -v systemctl >/dev/null 2>&1 || fail "systemd not found"
command -v apt-get >/dev/null 2>&1 || fail "apt-get not found"
# shellcheck disable=SC1091
os="$(. /etc/os-release && echo "$ID $VERSION_ID")"
[[ "$os" == "ubuntu 24.04" ]] || fail "Ubuntu 24.04 is required (found: $os)"
if [[ "${LENSA_TEST_SKIP_ARCH:-}" != 1 ]]; then
    [[ "$(uname -m)" == x86_64 ]] || fail "x86_64 is required (the release has no other build)"
fi
for f in "${SCRIPTS[@]}" "${UNITS[@]/#/systemd/}" nginx/lensa.conf nginx/default-deny.conf nginx/upstream-8080.conf nginx/upstream-8081.conf lensa.env.example; do
    [[ -f "$SCRIPT_DIR/$f" ]] || fail "missing $SCRIPT_DIR/$f (run from a full git clone)"
done

WORK="$(mktemp -d)"
trap 'rm -rf "${WORK:?}"' EXIT

log "installing packages"
export DEBIAN_FRONTEND=noninteractive
# A fresh VM often runs its own apt jobs for the first minutes: wait for their lock.
# That option does not cover the lock "update" takes, so that one is retried.
for ((i = 0; ; i++)); do
    apt-get -o DPkg::Lock::Timeout=300 update -qq && break
    ((i < 30)) || fail "apt-get update keeps failing"
    log "apt-get update failed (another apt job?), retrying in 10 s"
    sleep 10
done
apt-get -o DPkg::Lock::Timeout=300 install -y -qq postgresql-16 postgresql-16-postgis-3 nginx curl jq ufw openssl ca-certificates >/dev/null

if ! getent group "$RUN_AS" >/dev/null 2>&1; then
    log "creating group: $RUN_AS"
    groupadd --system "$RUN_AS"
fi
if ! id -u "$RUN_AS" >/dev/null 2>&1; then
    log "creating user: $RUN_AS"
    useradd --system --gid "$RUN_AS" --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$RUN_AS"
fi

install -d -m 0755 -o root -g root "$OPT_DIR" "$BIN_DIR" "$OPT_DIR/releases" "$VAR_DIR"
install -d -m 0750 -o "$RUN_AS" -g "$RUN_AS" "$VAR_DIR/data"
install -d -m 0700 -o root -g root "$STATE_DIR"
install -d -m 0750 -o root -g "$RUN_AS" "$ETC_DIR"
install -d -m 0700 -o root -g root "$TLS_DIR"
if [[ -f "$KEY" ]]; then
    chown root:root "$KEY"
    chmod 0600 "$KEY"
fi

if [[ -f "$ENV_FILE" ]]; then
    log "keeping existing $ENV_FILE"
    chown root:"$RUN_AS" "$ENV_FILE"
    chmod 0640 "$ENV_FILE"
else
    log "installing env template: $ENV_FILE"
    install -m 0640 -o root -g "$RUN_AS" "$SCRIPT_DIR/lensa.env.example" "$ENV_FILE"
fi

for s in "${SCRIPTS[@]}"; do
    install_if_changed "$SCRIPT_DIR/$s" "$BIN_DIR/$s" 0755
done
for u in "${UNITS[@]}"; do
    install_if_changed "$SCRIPT_DIR/systemd/$u" "/etc/systemd/system/$u" 0644
done
systemctl daemon-reload
log "installed scripts and systemd units"

# Postgres: peer authentication over the Unix socket, so the role has no password.
log "setting up Postgres"
systemctl enable --now postgresql >/dev/null 2>&1 || fail "could not start postgresql: journalctl -u postgresql@16-main"
for ((i = 0; i < 60; i++)); do
    pg_isready -q -h /var/run/postgresql && break
    sleep 1
done
pg_isready -q -h /var/run/postgresql || fail "Postgres does not answer: journalctl -u postgresql@16-main"
if [[ "$(psql_su -c "SELECT 1 FROM pg_roles WHERE rolname = 'lensa'")" != 1 ]]; then
    psql_su -c "CREATE ROLE lensa LOGIN"
    log "created the database role lensa"
fi
if [[ "$(psql_su -c "SELECT 1 FROM pg_database WHERE datname = 'lensa'")" != 1 ]]; then
    psql_su -c "CREATE DATABASE lensa OWNER lensa ENCODING 'UTF8' TEMPLATE template0 LOCALE 'C.UTF-8'"
    log "created the database lensa"
fi
# Only a superuser can create postgis, so it is done here and not by the migrations.
if [[ "$(psql_su -d lensa -c "SELECT 1 FROM pg_extension WHERE extname = 'postgis'")" != 1 ]]; then
    psql_su -d lensa -c "CREATE EXTENSION postgis"
    log "created the postgis extension"
fi
listen="$(psql_su -c "SHOW listen_addresses")"
for a in ${listen//,/ }; do
    case "$a" in
    localhost | 127.0.0.1 | ::1) ;;
    *) log "warning: Postgres listen_addresses is '$listen': it listens beyond loopback (the firewall still blocks 5432)" ;;
    esac
done

# Firewall: SSH and web only; Cloudflare-only access is enforced by nginx.
# Locking the operator out is the worst outcome, so every way of finding the SSH port counts.
# Ubuntu 24.04 starts sshd on demand (ssh.socket), and "sshd -T" fails without /run/sshd.
[[ -d /run/sshd ]] || install -d -m 0755 /run/sshd
ssh_ports=()
while IFS= read -r p; do
    [[ "$p" =~ ^[0-9]+$ ]] && ssh_ports+=("$p")
done < <({
    sshd -T 2>/dev/null | awk '$1 == "port" {print $2}' || true
    systemctl show ssh.socket -p Listen --value 2>/dev/null | sed -n 's/^\(.*:\)\{0,1\}\([0-9][0-9]*\) (Stream).*/\2/p' || true
    # Loopback listeners of sshd are X11 forwards, not logins.
    ss -Htlnp 2>/dev/null | awk '/\("sshd"/ && $4 !~ /^(127\.|\[::1\])/ {n = split($4, a, ":"); print a[n]}' || true
} | sort -un)
if ((${#ssh_ports[@]})); then
    for p in "${ssh_ports[@]}"; do
        ufw allow "$p/tcp" >/dev/null
    done
    log "ufw: SSH ports allowed: ${ssh_ports[*]}"
else
    log "warning: could not find the sshd port; allowing the OpenSSH profile or 22/tcp"
    if ufw app info OpenSSH >/dev/null 2>&1; then
        ufw allow OpenSSH >/dev/null
    else
        ufw allow 22/tcp >/dev/null
    fi
fi
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
ufw --force enable >/dev/null
log "ufw: SSH, 80/tcp, 443/tcp allowed; other incoming denied"

# nginx: our files, no Ubuntu default site, default-deny always on (no certificate needed), the
# Cloudflare ranges, then the site itself when everything it needs is there.
install -d -m 0755 -o root -g root "$UPSTREAM_DIR"
install_if_changed "$SCRIPT_DIR/nginx/upstream-8080.conf" "$UPSTREAM_DIR/upstream-8080.conf" 0644
install_if_changed "$SCRIPT_DIR/nginx/upstream-8081.conf" "$UPSTREAM_DIR/upstream-8081.conf" 0644
# The only record of the live port: created once, never changed here.
if [[ ! -e "$LIVE_LINK" && ! -L "$LIVE_LINK" ]]; then
    ln -s "$UPSTREAM_DIR/upstream-8080.conf" "$LIVE_LINK"
    log "created $LIVE_LINK -> upstream-8080.conf"
fi
install_if_changed "$SCRIPT_DIR/nginx/default-deny.conf" "$NGINX_DENY" 0644
rm -f /etc/nginx/sites-enabled/default
ln -sfn "$NGINX_DENY" "$NGINX_DENY_LINK"

DOMAIN="$(env_value DOMAIN)"
SMTP_URL="$(env_value SMTP_URL)"
MAIL_FROM="$(env_value MAIL_FROM)"

missing=() # why the site is not enabled
todo=()    # what the operator does about it
domain_ok=0
if [[ -z "$DOMAIN" ]]; then
    missing+=("DOMAIN is empty")
    todo+=("Set DOMAIN (the site's host name) in $ENV_FILE: sudoedit $ENV_FILE")
elif ((${#DOMAIN} > 253)) || ! [[ "$DOMAIN" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])$ ]]; then
    missing+=("DOMAIN is not a lower-case host name")
    todo+=("Fix DOMAIN in $ENV_FILE (like lensa.example.com, no https://, no slash): sudoedit $ENV_FILE")
else
    domain_ok=1
    sed "s/__DOMAIN__/$DOMAIN/g" "$SCRIPT_DIR/nginx/lensa.conf" >"$WORK/lensa.conf"
    install_if_changed "$WORK/lensa.conf" "$NGINX_SITE" 0644
fi
# The value is a secret: never printed.
smtp_ok=0 # the server starts with it
mail_on=1
# User and password: only characters a URL allows there, and complete %XX escapes.
smtp_re="^smtp://(([A-Za-z0-9._~!\$&'()*+,;=:-]|%[0-9A-Fa-f]{2})*@)?([A-Za-z0-9.-]+|\[[0-9A-Fa-f:]+\]):([0-9]{1,5})/?\$"
# The server refuses port 465 (implicit TLS). lensa-update has the same test.
# Empty is fine: the server runs with sign-in off.
if [[ -z "${SMTP_URL//[[:space:]]/}" ]]; then
    smtp_ok=1
    mail_on=0
elif [[ "$SMTP_URL" =~ :0*465/?$ ]]; then
    missing+=("SMTP_URL uses port 465 (implicit TLS), which is not supported")
    todo+=("Change the port of SMTP_URL in $ENV_FILE to the STARTTLS port, usually 587: sudoedit $ENV_FILE")
elif [[ "$SMTP_URL" =~ $smtp_re ]] && ((10#${BASH_REMATCH[4]} >= 1 && 10#${BASH_REMATCH[4]} <= 65535)); then
    smtp_ok=1
else
    missing+=("SMTP_URL is not like smtp://user:password@host:587")
    todo+=("Fix SMTP_URL in $ENV_FILE (STARTTLS, usually port 587; percent-encode special characters): sudoedit $ENV_FILE")
fi
if ((mail_on)) && [[ -z "$MAIL_FROM" ]]; then
    missing+=("MAIL_FROM is empty")
    todo+=("Set MAIL_FROM in $ENV_FILE, e.g. MAIL_FROM=Lensa <login@example.com>")
fi

cert_problem=""
if [[ ! -s "$CERT" || ! -s "$KEY" ]]; then
    cert_problem="$CERT and $KEY are not both there"
elif ! openssl x509 -in "$CERT" -noout >/dev/null 2>&1; then
    cert_problem="$CERT is not a PEM certificate"
elif ! openssl pkey -in "$KEY" -passin pass: -noout >/dev/null 2>&1; then
    cert_problem="$KEY is not a PEM private key without a passphrase"
elif [[ "$(openssl x509 -in "$CERT" -noout -pubkey)" != "$(openssl pkey -in "$KEY" -passin pass: -pubout 2>/dev/null)" ]]; then
    cert_problem="the certificate and the key do not belong together"
elif ! openssl x509 -in "$CERT" -noout -checkend 0 >/dev/null; then
    cert_problem="the certificate has expired"
# -checkhost exits 0 either way in OpenSSL 3.0: only the text tells.
elif ((domain_ok)) && ! openssl x509 -in "$CERT" -noout -checkhost "$DOMAIN" | grep -q ' does match certificate'; then
    cert_problem="the certificate does not cover $DOMAIN"
elif ! openssl x509 -in "$CERT" -noout -checkend $((30 * 86400)) >/dev/null; then
    log "warning: the certificate expires within 30 days ($(openssl x509 -in "$CERT" -noout -enddate))"
fi
if [[ -n "$cert_problem" ]]; then
    missing+=("$cert_problem")
    todo+=("Cloudflare dashboard > SSL/TLS > Origin Server > Create Certificate for your host name, then
       sudo nano $CERT     (paste the certificate)
       sudo nano $KEY     (paste the private key)")
fi

# Out of the way before nginx -t runs (in lensa-cf-ips too): the site needs all of the above and the
# ranges file, and a configuration nginx rejects blocks every later reload.
if ((${#missing[@]})) || [[ ! -s "$CF_CONF" ]]; then
    rm -f "$NGINX_LINK"
fi
if ! "$BIN_DIR/lensa-cf-ips"; then
    if [[ -s "$CF_CONF" ]]; then
        log "warning: lensa-cf-ips failed; keeping the existing $CF_CONF"
    else
        missing+=("there are no Cloudflare address ranges ($CF_CONF)")
        todo+=("Check that this VM reaches https://www.cloudflare.com/ips-v4 (journalctl -u lensa-cf-ips)")
    fi
fi

site_on=0
if ((${#missing[@]} == 0)); then
    ln -sfn "$NGINX_SITE" "$NGINX_LINK"
    if nginx -t >"$WORK/nginx-t" 2>&1; then
        site_on=1
    else
        rm -f "$NGINX_LINK"
        cat "$WORK/nginx-t" >&2
        missing+=("nginx -t fails with the site enabled (output above)")
        todo+=("Fix what nginx -t reported")
    fi
fi
nginx -t >"$WORK/nginx-t" 2>&1 || {
    cat "$WORK/nginx-t" >&2
    fail "nginx -t fails even without the site; see above"
}
systemctl enable nginx >/dev/null 2>&1 || log "warning: could not enable nginx"
if systemctl is-active --quiet nginx; then
    systemctl reload nginx
else
    systemctl start nginx
fi
if ((site_on)); then
    log "nginx site enabled"
else
    log "the nginx site stays disabled (default-deny is active)"
fi

# A rerun means something was fixed: the last failure may have been a setting, not the build.
lock_updater
rm -f "$STATE_DIR/bad.sha256"
exec 9>&-

log "installing the server binary"
# A oneshot: start waits until it has finished.
systemctl start lensa-update.service || log "warning: the update failed: journalctl -u lensa-update"

# A changed env file or unit reaches the live instance only through a restart. Compared with the
# running process, so a run that stopped before this point is repaired by the next one.
lock_updater
port="$(live_port)"
if [[ -n "$port" ]] && ((domain_ok && smtp_ok)) && systemctl is-active --quiet "lensa@$port"; then
    pid="$(systemctl show -p MainPID --value "lensa@$port")"
    age="$(ps -o etimes= -p "$pid" | tr -d ' ' || true)"
    if [[ "$age" =~ ^[0-9]+$ ]]; then
        started=$(($(date +%s) - age))
        if (($(stat -c %Y "$ENV_FILE") >= started || $(stat -c %Y /etc/systemd/system/lensa@.service) >= started)); then
            log "restarting lensa@$port: the settings or the unit changed"
            systemctl reset-failed "lensa@$port" >/dev/null 2>&1 || true
            if ! systemctl restart "lensa@$port" || ! wait_health "$port" "$(live_version "$port")"; then
                log "warning: lensa@$port is not healthy after the restart: journalctl -u lensa@$port"
                todo+=("lensa@$port is not healthy: check the settings and journalctl -u lensa@$port")
            fi
        fi
    fi
fi
exec 9>&-

# First load of the places.
port="$(live_port)"
if [[ -n "$port" && -x "$OPT_DIR/slot-$port/lensa" ]]; then
    if has_pois_table && [[ "$(psql_su -d lensa -c "SELECT count(*) FROM pois")" == 0 ]]; then
        log "loading the places of London (downloads about 125 MB, takes a while)"
        if ! "$BIN_DIR/lensa-seed"; then
            log "warning: the load failed, the map has no places"
            todo+=("Load the places again: sudo $BIN_DIR/lensa-seed")
        fi
    fi
elif ((domain_ok && smtp_ok)); then
    log "no server binary installed: the GitHub release 'server' does not exist yet or the build failed"
    todo+=("Publish a build (Actions > Publish server binary > Run workflow on master); the timer installs it within
       2 minutes. Then rerun this script to load the places. If it did not install: journalctl -u lensa-update")
fi

systemctl enable --now "${TIMERS[@]}" >/dev/null

# Status.
log "status"
if ((site_on)); then
    echo "nginx site: enabled for https://$DOMAIN"
else
    echo "nginx site: NOT enabled, because:"
    printf '  - %s\n' "${missing[@]}"
fi
if ((!mail_on)); then
    echo "sign-in: off (SMTP_URL is empty)"
    todo+=("Optional, to turn on sign-in by mail: set SMTP_URL and MAIL_FROM in $ENV_FILE (sudoedit $ENV_FILE),
       then rerun this script")
elif ((smtp_ok)) && [[ -n "$MAIL_FROM" ]]; then
    echo "sign-in: by mail"
fi
port="$(live_port)"
printf 'live port: %s\n' "${port:-unknown}"
if [[ -n "$port" && -x "$OPT_DIR/slot-$port/lensa" ]]; then
    printf 'version: %s\n' "$(live_version "$port" || echo 'no answer')"
    printf 'health: %s\n' "$(curl -fsS -m 3 "http://127.0.0.1:$port/health" 2>/dev/null || echo 'not answering')"
else
    echo "version: not installed"
fi
echo "instances (active / enabled):"
for p in 8080 8081; do
    printf '  lensa@%s: %s / %s\n' "$p" "$(systemctl is-active "lensa@$p" 2>/dev/null || true)" "$(systemctl is-enabled "lensa@$p" 2>/dev/null || true)"
done
printf 'postgres: %s\n' "$(pg_isready -h /var/run/postgresql || true)"
if has_pois_table; then
    printf 'places: %s\n' "$(psql_su -d lensa -c "SELECT count(*) FROM pois")"
else
    echo "places: no table yet"
fi
if [[ -s "$CERT" ]]; then
    printf 'certificate: %s\n' "$(openssl x509 -in "$CERT" -noout -enddate 2>/dev/null || echo 'unreadable')"
else
    echo "certificate: none"
fi
echo "timers:"
systemctl list-timers --no-pager 'lensa-*' || true

if ((site_on)); then
    todo+=("In Cloudflare check: proxied DNS record for $DOMAIN, SSL/TLS Full (strict), Browser Cache TTL
       'Respect Existing Headers' (see infra/README.md)")
else
    todo+=("Rerun this script: cd $SCRIPT_DIR && sudo ./init-lensa.sh")
fi
echo
echo "To do:"
n=0
for t in "${todo[@]}"; do
    n=$((n + 1))
    printf '  %d. %s\n' "$n" "$t"
done
log "provisioning complete"
