#!/usr/bin/env bash
# The site is on this server's database now: protects it from being overwritten and moves the QR server to it.
set -euo pipefail; umask 077
. /etc/wabek-db/keys.env; touch /etc/wabek-db/live
# A file of its own: a later install rewrites /etc/wabek-baileys.env with the old address.
printf 'SUPABASE_URL="https://db.webek.org"\nSUPABASE_SERVICE_KEY="%s"\n' "$SERVICE_KEY" > /etc/wabek-baileys-db.env
install -d -m 755 /etc/systemd/system/wabek-baileys.service.d; printf '[Service]\nEnvironmentFile=/etc/wabek-baileys-db.env\n' > /etc/systemd/system/wabek-baileys.service.d/db.conf; chmod 644 /etc/systemd/system/wabek-baileys.service.d/db.conf
systemctl daemon-reload; systemctl start wabek-baileys; sleep 20
P=$(systemctl show -p MainPID --value wabek-baileys); echo "QR $(systemctl is-active wabek-baileys) $(date -u +%T), database: $(tr '\0' '\n' < /proc/$P/environ | grep ^SUPABASE_URL=)"
journalctl -u wabek-baileys --since -1min --no-pager -o cat | grep -iE "connected|startup|fail|error|backup" | sed -E 's/[0-9]{8,}/<n>/g' | cut -c1-180 | tail -14
/usr/local/sbin/wabek-db-backup >/tmp/wabek-bk.log 2>&1 && echo "backup: $(ls -t /var/lib/wabek-db/backup/db | head -1)" || tail -3 /tmp/wabek-bk.log
