#!/usr/bin/env bash
# Runs ON the cPanel/WHM server as root (sent over SSH by
# .github/workflows/wa-web-server.yml). Installs the WABEK WhatsApp Web server as
# a systemd service behind Apache on its own subdomain, with an AutoSSL certificate.
#
#   remote.sh install <domain>   code + Node + service + Apache proxy (restarts it only if it was running)
#   remote.sh start|stop|restart|status|logs <domain>
#
# Files:  /opt/wabek-baileys (code) · /opt/wabek-node (Node.js) · /var/lib/wabek-baileys/sessions
#         /etc/wabek-baileys.env (settings, root only) · /etc/systemd/system/wabek-baileys.service
set -euo pipefail

ACTION=${1:?action}
DOMAIN=${2:?domain}
APP=wabek-baileys
SVC_USER=wabek
CODE=/opt/$APP
NODE_DIR=/opt/wabek-node
NODE_VERSION=v20.18.1
DATA=/var/lib/$APP
ENV_FILE=/etc/$APP.env
UNIT=/etc/systemd/system/$APP.service
PORT=3101
STAGE=${STAGE:-/root/.wabek-deploy}

log() { printf '\n== %s\n' "$*"; }
warn() { printf '::warning::%s\n' "$*"; }
die() { printf '::error::%s\n' "$*"; exit 1; }

[ "$(id -u)" = 0 ] || die "Must run as root."
command -v systemctl >/dev/null || die "systemd is required."

secret() { grep -E '^SERVER_SECRET=' "$ENV_FILE" 2>/dev/null | head -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//"; }

health() {
  # Waits for the local server, then prints a summary without phone numbers.
  local i out
  for i in $(seq 1 60); do
    if curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then break; fi
    sleep 2
  done
  curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null || { journalctl -u $APP -n 60 --no-pager || true; die "The server did not start."; }
  for i in $(seq 1 90); do
    out=$(curl -fsS -H "X-Secret: $(secret)" "http://127.0.0.1:$PORT/instances" 2>/dev/null || true)
    if printf '%s' "$out" | grep -q '"restoreDone":true'; then break; fi
    sleep 2
  done
  printf '%s' "$out" | "$NODE_DIR/bin/node" -e '
    let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
      try {
        const j = JSON.parse(s), list = j.instances || []
        const n = k => list.filter(i => i.status === k).length
        console.log(`restoreDone=${j.restoreDone} sessions=${list.length} connected=${n("connected")} qr_pending=${n("qr_pending")} initializing=${n("initializing")} persistent=${j.persistent} supabaseBackup=${j.supabaseBackup}`)
      } catch { console.log("(no session details: check SERVER_SECRET in the settings)") }
    })'
  if command -v curl >/dev/null; then
    code=$(curl -s -o /dev/null -w '%{http_code}' "https://$DOMAIN/health" || true)
    echo "https://$DOMAIN/health → HTTP $code"
  fi
}

# A certificate browsers and WABEK accept (cPanel first puts up a self-signed one).
trusted_cert() { curl -s -o /dev/null -m 10 "https://$DOMAIN/health"; }

install_node() {
  if [ -x "$NODE_DIR/bin/node" ] && [ "$("$NODE_DIR/bin/node" -v)" = "$NODE_VERSION" ]; then return; fi
  log "Installing Node.js $NODE_VERSION"
  local arch
  case "$(uname -m)" in x86_64) arch=x64 ;; aarch64|arm64) arch=arm64 ;; *) die "Unsupported CPU $(uname -m)" ;; esac
  local tgz="node-$NODE_VERSION-linux-$arch.tar.xz" tmp
  tmp=$(mktemp -d)
  curl -fsSL "https://nodejs.org/dist/$NODE_VERSION/$tgz" -o "$tmp/$tgz"
  curl -fsSL "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt"
  (cd "$tmp" && grep " $tgz\$" SHASUMS256.txt | sha256sum -c -) || die "Node.js download checksum mismatch."
  rm -rf "$NODE_DIR.new" && mkdir -p "$NODE_DIR.new"
  tar -xJf "$tmp/$tgz" -C "$NODE_DIR.new" --strip-components=1
  rm -rf "$NODE_DIR" && mv "$NODE_DIR.new" "$NODE_DIR"
  rm -rf "$tmp"
  "$NODE_DIR/bin/node" -v
}

write_env() {
  # New settings (copied from Railway) arrive in $STAGE/env, as KEY=value lines or JSON.
  if [ -s "$STAGE/env" ]; then
    log "Writing settings to $ENV_FILE"
    local tmp; tmp=$(mktemp)
    "$NODE_DIR/bin/node" -e '
      const fs = require("fs")
      const raw = fs.readFileSync(process.argv[1], "utf8").replace(/^﻿/, "").trim()
      let pairs = []
      if (raw.startsWith("{")) pairs = Object.entries(JSON.parse(raw))
      else for (const line of raw.split(/\r?\n/)) {
        const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
        if (!m) continue
        let v = m[2].trim()
        if ((v.startsWith("\"") && v.endsWith("\"")) || (v.startsWith("\x27") && v.endsWith("\x27"))) v = v.slice(1, -1)
        pairs.push([m[1], v])
      }
      const drop = /^(RAILWAY_|NIXPACKS_)|^(PORT|HOST|SESSIONS_DIR|NODE_ENV)$/
      const out = pairs.filter(([k]) => !drop.test(k)).map(([k, v]) => `${k}=${JSON.stringify(String(v))}`)
      if (!out.some(l => l.startsWith("SERVER_SECRET="))) { console.error("SERVER_SECRET is missing from the settings."); process.exit(2) }
      out.push(`PORT="'"$PORT"'"`, `HOST="127.0.0.1"`, `SESSIONS_DIR="'"$DATA"'/sessions"`, `NODE_ENV="production"`)
      fs.writeFileSync(process.argv[2], out.join("\n") + "\n")
      console.log(`${out.length} settings: ` + out.map(l => l.split("=")[0]).join(", "))
    ' "$STAGE/env" "$tmp" || { rm -f "$tmp"; die "Could not read the WA_WEB_ENV settings."; }
    install -m 600 -o root -g root "$tmp" "$ENV_FILE"
    rm -f "$tmp"
  fi
  [ -s "$ENV_FILE" ] || die "No settings yet: add the WA_WEB_ENV secret (Railway → Variables → Raw Editor) and run install again."
}

install_code() {
  log "Installing the server code"
  [ -s "$STAGE/code.tgz" ] || die "Code archive missing."
  rm -rf "$CODE.new" && mkdir -p "$CODE.new"
  tar -xzf "$STAGE/code.tgz" -C "$CODE.new"
  (cd "$CODE.new" && PATH="$NODE_DIR/bin:$PATH" npm install --omit=dev --no-audit --no-fund --loglevel=error)
  rm -rf "$CODE.old"
  [ -d "$CODE" ] && mv "$CODE" "$CODE.old"
  mv "$CODE.new" "$CODE"
  chown -R root:root "$CODE"
}

install_service() {
  id -u $SVC_USER >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /sbin/nologin $SVC_USER
  mkdir -p "$DATA/sessions"
  chown -R $SVC_USER:$SVC_USER "$DATA"
  chmod 700 "$DATA" "$DATA/sessions"
  cat > "$UNIT" <<EOF
[Unit]
Description=WABEK WhatsApp Web server
After=network-online.target
Wants=network-online.target

[Service]
User=$SVC_USER
Group=$SVC_USER
WorkingDirectory=$CODE
EnvironmentFile=$ENV_FILE
ExecStart=$NODE_DIR/bin/node --max-old-space-size=1536 server.js
Restart=always
RestartSec=5
KillSignal=SIGTERM
TimeoutStopSec=20
LimitNOFILE=65536
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=full
ProtectHome=true
ReadWritePaths=$DATA

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
}

install_proxy() {
  log "Apache proxy for https://$DOMAIN"
  [ -x /scripts/whoowns ] || die "cPanel tools not found (/scripts/whoowns)."
  local root=${DOMAIN#*.} sub=${DOMAIN%%.*} owner
  owner=$(/scripts/whoowns "$DOMAIN" 2>/dev/null || true)
  if [ -z "$owner" ]; then
    owner=$(/scripts/whoowns "$root" 2>/dev/null || true)
    [ -n "$owner" ] || die "No cPanel account owns $root. Create it in WHM first, or choose another domain."
    echo "Creating subdomain $DOMAIN in cPanel account $owner"
    uapi --user="$owner" SubDomain addsubdomain domain="$sub" rootdomain="$root" dir="$DOMAIN" disallowdot=0 >/tmp/wabek-subdomain.log 2>&1 || true
    [ "$(/scripts/whoowns "$DOMAIN" 2>/dev/null || true)" = "$owner" ] || { cat /tmp/wabek-subdomain.log; die "cPanel refused to create $DOMAIN."; }
  fi
  echo "cPanel account: $owner"

  # Only the service's own addresses, never "/" with an exception for /.well-known: on our
  # LiteSpeed host AutoSSL's check still got a 503 from the proxy, so no certificate came.
  local conf="<IfModule mod_proxy.c>
  ProxyPreserveHost On
  ProxyRequests Off
  ProxyTimeout 120
  ProxyPass /health http://127.0.0.1:$PORT/health retry=0
  ProxyPass /instances http://127.0.0.1:$PORT/instances retry=0
  ProxyPass /instance/ http://127.0.0.1:$PORT/instance/ retry=0
</IfModule>"
  local base=/etc/apache2/conf.d/userdata kind
  for kind in std ssl; do
    mkdir -p "$base/$kind/2_4/$owner/$DOMAIN"
    printf '# WABEK WhatsApp Web server (managed by wa-web-server.yml)\n%s\n' "$conf" > "$base/$kind/2_4/$owner/$DOMAIN/wabek-proxy.conf"
  done
  /scripts/rebuildhttpdconf >/dev/null
  if ! /usr/sbin/apachectl -t >/dev/null 2>&1 && ! /usr/sbin/httpd -t >/dev/null 2>&1; then
    # Never leave Apache broken for the other sites.
    rm -f "$base"/{std,ssl}/2_4/"$owner"/"$DOMAIN"/wabek-proxy.conf
    /scripts/rebuildhttpdconf >/dev/null
    die "Apache rejected the proxy settings (is mod_proxy installed in EasyApache?). Nothing was changed."
  fi
  /scripts/restartsrv_httpd >/dev/null
  [ -d /usr/local/lsws ] && warn "LiteSpeed detected: check that it honours ProxyPass for $DOMAIN."

  # DNS + certificate
  local ip dns
  ip=$(curl -fsS4 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')
  dns=$(getent ahostsv4 "$DOMAIN" 2>/dev/null | awk 'NR==1{print $1}' || true)
  if [ -z "$dns" ]; then warn "$DOMAIN has no DNS record yet. Add an A record: $DOMAIN → $ip"
  elif [ "$dns" != "$ip" ]; then warn "$DOMAIN points to $dns, this server is $ip."
  else echo "DNS ok: $DOMAIN → $ip"; fi
  if trusted_cert; then echo "SSL certificate ok."; return; fi
  echo "Requesting an AutoSSL certificate for $owner (can take a few minutes)…"
  timeout 420 /usr/local/cpanel/bin/autossl_check --user="$owner" 2>&1 | grep -F "$DOMAIN" | tail -15 || true
  for _ in $(seq 1 12); do trusted_cert && break; sleep 5; done
  if trusted_cert; then echo "SSL certificate ok."
  else warn "$DOMAIN has no trusted certificate yet: do not point WABEK to it. Check: /usr/local/cpanel/bin/autossl_check --user=$owner"; fi
}

case "$ACTION" in
  install)
    install_node
    write_env
    install_code
    install_service
    install_proxy
    if systemctl is-active --quiet $APP; then
      log "Restarting the running server with the new code"
      systemctl restart $APP
      health
    else
      log "Installed, NOT started."
      echo "Stop the Railway server first (two servers on the same numbers fight each other), then run this workflow with action=start."
    fi
    ;;
  start)
    [ -f "$UNIT" ] || die "Not installed yet: run action=install first."
    systemctl enable --now $APP
    health
    ;;
  restart) systemctl restart $APP; health ;;
  stop) systemctl disable --now $APP; echo "Stopped." ;;
  status) systemctl --no-pager status $APP | head -15 || true; systemctl is-active --quiet $APP && health ;;
  logs) journalctl -u $APP -n 300 --no-pager ;;
  *) die "Unknown action $ACTION" ;;
esac
