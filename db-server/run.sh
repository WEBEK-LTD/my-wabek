#!/usr/bin/env bash
# on-runner
# Requests that must ask the database every time, through the unpublished version.
set -uo pipefail
P=https://6b3437bffa1b38d55a749a46--wabek.netlify.app
q() { ssh wabek-host '. /etc/wabek-db/keys.env; PODMAN_IGNORE_CGROUPSV1_WARNING=1 podman exec -i -e PGPASSWORD=$PG_PASSWORD wabek-db-pg psql -h 127.0.0.1 -p 54322 -U supabase_admin -d postgres -qAtX' 2>/dev/null; }
n() { echo "select xact_commit from pg_stat_database where datname='postgres'" | q; }
run() { local b=$1; seq 1 $2 | xargs -P $3 -I{} curl -s -m 30 -o /tmp/body{} -w '%{http_code} %{exitcode} %{time_total}\n' -H "X-API-Key: wbk_not_a_real_key_$RANDOM{}" "$b/api/v1/contacts?x={}" > /tmp/r; echo "$(awk '{print $1,$2}' /tmp/r | sort | uniq -c | paste -sd';') middle $(sort -k3 -n /tmp/r | awk '{a[NR]=$3} END {print a[int((NR+1)/2)]" max "a[NR]}')"; }
curl -sv -m 30 -H "X-API-Key: wbk_not_a_real_key" "$P/api/v1/contacts" 2>&1 | grep -iE "^< (HTTP|cache|x-nf)|^\{" | head
a=$(n); sleep 3; b=$(n); echo "idle: $((b-a))"
a=$(n); echo "new, 1 at a time: $(run $P 15 1)"; b=$(n); echo "database transactions: $((b-a))"
a=$(n); echo "new, 20 at a time: $(run $P 150 20)"; sleep 1; b=$(n); echo "database transactions: $((b-a))"
echo "live, 1 at a time: $(run https://waabek.com 15 1)"; echo "live, 20 at a time: $(run https://waabek.com 150 20)"
