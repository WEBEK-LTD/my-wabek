#!/usr/bin/env bash
# Rehearsal on the trial database: writing through the API is stopped and allowed again, reading goes on.
set -uo pipefail
[ ! -e /etc/wabek-db/live ] || { echo "live: not tested here"; exit 1; }
. /etc/wabek-db/keys.env; export PODMAN_IGNORE_CGROUPSV1_WARNING=1
sql() { podman exec -i -e PGPASSWORD=$PG_PASSWORD wabek-db-pg psql -h 127.0.0.1 -p 54322 -U supabase_admin -d postgres -qAtX -c "$1"; }
H=(-H "apikey: $SERVICE_KEY" -H "Authorization: Bearer $SERVICE_KEY" -H 'content-type: application/json'); G=http://127.0.0.1:54321/rest/v1
try() { echo "$1: read $(curl -s -m 20 -o /dev/null -w '%{http_code}' "${H[@]}" "$G/users?select=id&limit=1") write $(curl -s -m 20 -w ' %{http_code}' "${H[@]}" -X PATCH -d '{"name":"x"}' "$G/contacts?id=eq.00000000-0000-4000-8000-000000000000" | cut -c1-140)"; }
end() { sql "select count(pg_terminate_backend(pid)) from pg_stat_activity where usename='authenticator'" >/dev/null; sleep 4; }
try before
sql "alter role authenticator set default_transaction_read_only = on"; end; try stopped
sql "alter role authenticator reset default_transaction_read_only"; end; try "allowed again"
echo "role settings: $(sql "select rolconfig from pg_roles where rolname='authenticator'")"
echo "services that name Supabase: $(grep -lE 'supabase\.co' /etc/wabek-*.env /etc/systemd/system/wabek-*.service 2>/dev/null | xargs -n1 basename 2>/dev/null | paste -sd' ')"
grep -hoE '^[A-Z_]*SUPABASE[A-Z_]*' /etc/wabek-*.env | sort | uniq -c
for n in pg rest auth storage gw long; do printf '%s ' "$n=$(systemctl is-active wabek-db-$n)"; done; echo; systemctl list-timers wabek-db-backup.timer --no-pager | sed -n 2p; ls -t /var/lib/wabek-db/backup/db 2>/dev/null | head -3
