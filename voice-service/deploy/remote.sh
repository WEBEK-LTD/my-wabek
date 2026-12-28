#!/usr/bin/env bash
# Runs ON the cPanel/WHM server as root (sent over SSH by
# .github/workflows/wa-web-server.yml, service "voice"). Installs the WABEK voice &
# video service as a systemd service behind https://<domain>/voice — the address the
# WhatsApp Web server already has, so no DNS record or certificate of its own.
#
#   remote.sh install <domain>        code + ffmpeg + service + web server addresses, (re)started and checked
#   remote.sh start|stop|restart|status|logs <domain>
#   remote.sh share-secret <domain>   VOICE_SERVICE_SECRET, encrypted for the public key in SEAL_KEY
#
# Files:  /opt/wabek-voice (code) · /opt/wabek-ffmpeg · /opt/wabek-node (from the WhatsApp Web server)
#         /etc/wabek-voice.env (settings, root only) · /etc/systemd/system/wabek-voice.service
# Paths that are deleted are written out in full, never built from variables.
set -euo pipefail

ACTION=${1:?action}
DOMAIN=${2:?domain}
APP=wabek-voice
NODE=/opt/wabek-node/bin/node
FFMPEG_URL=https://github.com/BtbN/FFmpeg-Builds/releases/download/autobuild-2026-11-30-12-45/ffmpeg-n8.1.3-1018-g945159fc5b-linux64-gpl-8.1.tar.xz
FFMPEG_SHA=3bd3f0fbc19de29dc1ab395ca8539cd4f202d6a95be6a7ff7a8e2ddb966f92da
ENV_FILE=/etc/wabek-voice.env
UNIT=/etc/systemd/system/wabek-voice.service
PORT=3102
# Uploaded files and downloads; the workflow removes it afterwards.
STAGE=/root/.wabek-deploy

log() { printf '\n== %s\n' "$*"; }
die() { printf '::error::%s\n' "$*"; exit 1; }

[ "$(id -u)" = 0 ] || die "Must run as root."
command -v systemctl >/dev/null || die "systemd is required."
[ -x "$NODE" ] || die "Install the WhatsApp Web server first (it brings Node.js and the address $DOMAIN)."

health() {
  for _ in $(seq 1 20); do curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null 2>&1 && break; sleep 1; done
  curl -fsS "http://127.0.0.1:$PORT/health" >/dev/null || { journalctl -u $APP -n 40 --no-pager || true; die "The service did not start."; }
  log "Checking https://$DOMAIN/voice"
  # As the service's own user, with its settings.
  (set -a; . "$ENV_FILE"; set +a; cd /opt/wabek-voice; /usr/sbin/runuser -u $APP -- "$NODE" src/selfcheck.mjs "https://$DOMAIN/voice") || die "A check failed (see above)."
}

install_ffmpeg() {
  [ "$(uname -m)" = x86_64 ] || die "Unsupported CPU $(uname -m)."
  [ "$(cat /opt/wabek-ffmpeg/.sha256 2>/dev/null || true)" = "$FFMPEG_SHA" ] && return
  log "Installing ffmpeg"
  curl -fsSL "$FFMPEG_URL" -o "$STAGE/ffmpeg.tar.xz"
  echo "$FFMPEG_SHA  $STAGE/ffmpeg.tar.xz" | sha256sum -c - >/dev/null || die "ffmpeg download checksum mismatch."
  # Unpacked over an older version; the mark is written last.
  mkdir -p /opt/wabek-ffmpeg
  tar -xJf "$STAGE/ffmpeg.tar.xz" -C /opt/wabek-ffmpeg --strip-components=2 --no-same-owner --unlink-first --wildcards '*/bin/ffmpeg' '*/bin/ffprobe'
  chmod 755 /opt/wabek-ffmpeg /opt/wabek-ffmpeg/ffmpeg /opt/wabek-ffmpeg/ffprobe
  /opt/wabek-ffmpeg/ffmpeg -version | sed -n 1p
  echo "$FFMPEG_SHA" > /opt/wabek-ffmpeg/.sha256
}

write_env() {
  # Made once; kept on every later install (the app has the same secret).
  [ -s "$ENV_FILE" ] && return
  log "Creating $ENV_FILE"
  (umask 077; cat > "$ENV_FILE" <<EOF
APP_URL="https://waabek.com"
VOICE_SERVICE_SECRET="$(openssl rand -hex 32)"
HOST="127.0.0.1"
PORT="$PORT"
NODE_ENV="production"
PATH="/opt/wabek-ffmpeg:/usr/bin:/bin"
FONT_LATIN="/opt/wabek-voice/fonts/NotoSans-Bold.ttf"
FONT_ARABIC="/opt/wabek-voice/fonts/NotoSansArabic-Bold.ttf"
FONT_FALLBACK="/opt/wabek-voice/fonts/DejaVuSans-Bold.ttf"
EOF
  )
}

install_code() {
  log "Installing the service code"
  [ -s "$STAGE/code.tgz" ] || die "Code archive missing."
  rm -rf /opt/wabek-voice.new
  mkdir -p /opt/wabek-voice.new
  tar -xzf "$STAGE/code.tgz" -C /opt/wabek-voice.new --no-same-owner
  (cd /opt/wabek-voice.new && PATH="/opt/wabek-node/bin:$PATH" npm ci --omit=dev --no-audit --no-fund --loglevel=error)
  chmod -R a+rX /opt/wabek-voice.new
  rm -rf /opt/wabek-voice.old
  if [ -d /opt/wabek-voice ]; then mv /opt/wabek-voice /opt/wabek-voice.old; fi
  mv /opt/wabek-voice.new /opt/wabek-voice
}

install_service() {
  id -u $APP >/dev/null 2>&1 || useradd --system --no-create-home --home-dir / --shell /sbin/nologin $APP
  cat > "$UNIT" <<EOF
[Unit]
Description=WABEK voice and video service
After=network-online.target
Wants=network-online.target

[Service]
User=$APP
Group=$APP
WorkingDirectory=/opt/wabek-voice
EnvironmentFile=$ENV_FILE
ExecStart=$NODE src/server.mjs
Restart=always
RestartSec=5
TimeoutStopSec=20
# The websites and the QR numbers on this server come first.
CPUWeight=50
MemoryMax=2G
LimitNOFILE=65536
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict
ProtectHome=true

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
}

web_server_ok() { /usr/sbin/apachectl -t >/dev/null 2>&1 || /usr/sbin/httpd -t >/dev/null 2>&1; }

install_proxy() {
  log "Web server addresses under https://$DOMAIN/voice"
  local owner kind file changed=0
  owner=$(/scripts/whoowns "$DOMAIN" 2>/dev/null || true)
  [ -n "$owner" ] || die "$DOMAIN is not on this server: install the WhatsApp Web server first."
  local conf="# WABEK voice and video service (managed by wa-web-server.yml)
<IfModule mod_proxy.c>
  ProxyPass /voice/twilio ws://127.0.0.1:$PORT/twilio retry=0
  ProxyPass /voice/vonage ws://127.0.0.1:$PORT/vonage retry=0
  ProxyPass /voice/health http://127.0.0.1:$PORT/health retry=0
  ProxyPass /voice/render http://127.0.0.1:$PORT/render retry=0
</IfModule>"
  local files=("/etc/apache2/conf.d/userdata/std/2_4/$owner/$DOMAIN/wabek-voice.conf" "/etc/apache2/conf.d/userdata/ssl/2_4/$owner/$DOMAIN/wabek-voice.conf")
  for file in "${files[@]}"; do
    [ "$(cat "$file" 2>/dev/null || true)" = "$conf" ] && continue
    mkdir -p "$(dirname "$file")"; printf '%s\n' "$conf" > "$file"; changed=1
  done
  if [ $changed = 0 ]; then echo "Already set."; return; fi
  /scripts/rebuildhttpdconf >/dev/null
  if ! web_server_ok; then
    # Never leave the web server broken for the other sites.
    for file in "${files[@]}"; do echo '# WABEK voice: switched off, the web server refused the settings' > "$file"; done
    /scripts/rebuildhttpdconf >/dev/null
    die "The web server refused the settings. They were taken out again."
  fi
  /scripts/restartsrv_httpd >/dev/null
  sleep 3
}

case "$ACTION" in
  install)
    echo "CPU cores: $(nproc) · memory free: $(free -m | awk '/^Mem/{print $7}') MB · disk free: $(df -Pm /opt | awk 'NR==2{print $4}') MB"
    install_ffmpeg
    install_code
    write_env
    install_service
    install_proxy
    systemctl enable $APP >/dev/null 2>&1
    systemctl restart $APP
    health
    ;;
  start) [ -f "$UNIT" ] || die "Not installed yet: run action=install first."; systemctl enable --now $APP; health ;;
  restart) systemctl restart $APP; health ;;
  stop) systemctl disable --now $APP; echo "Stopped." ;;
  status) systemctl --no-pager status $APP | sed -n 1,15p || true; systemctl is-active --quiet $APP && health ;;
  logs) journalctl -u $APP -n 300 --no-pager ;;
  share-secret)
    # For whoever sets the same secret in the app: only the holder of the private key can read it.
    [ -n "${SEAL_KEY:-}" ] || die "seal_key is empty."
    printf '%s' "$SEAL_KEY" | base64 -d > "$STAGE/seal.pem"
    printf 'SEALED:'; (. "$ENV_FILE"; printf '%s' "$VOICE_SERVICE_SECRET") | openssl pkeyutl -encrypt -pubin -inkey "$STAGE/seal.pem" -pkeyopt rsa_padding_mode:oaep | base64 -w0; echo
    ;;
  *) die "Unknown action $ACTION" ;;
esac
