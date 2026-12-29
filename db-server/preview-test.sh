#!/usr/bin/env bash
# on-runner
# Counts the requests that reach the new database while the unpublished version is used.
set -uo pipefail
P=https://6b3437bffa1b38d55a749a46--wabek.netlify.app
q() { ssh wabek-host '. /etc/wabek-db/keys.env; PODMAN_IGNORE_CGROUPSV1_WARNING=1 podman exec -i -e PGPASSWORD=$PG_PASSWORD wabek-db-pg psql -h 127.0.0.1 -p 54322 -U supabase_admin -d postgres -qAtX' 2>/dev/null; }
n() { echo "select (select xact_commit from pg_stat_database where datname='postgres'), (select seq_scan+coalesce(idx_scan,0) from pg_stat_user_tables where relname='plans' and schemaname='public')" | q; }
echo "before $(n)"; sleep 5; echo "idle 5s $(n)"
for t in 1 2; do seq 1 200 | xargs -P 25 -I{} curl -s -m 30 -o /dev/null -w '%{http_code} %{exitcode} %{time_total}\n' "$P/api/plans?x=$t{}" > /tmp/r; awk '{print $1,$2}' /tmp/r | sort | uniq -c | paste -sd';'; sort -k3 -n /tmp/r | tail -2 | paste -sd';'; done
sleep 2; echo "after 400 $(n)"
seq 1 200 | xargs -P 25 -I{} curl -s -m 30 -o /dev/null -w '%{http_code} %{exitcode}\n' "https://waabek.com/api/plans?x={}" | sort | uniq -c | paste -sd';' | sed 's/^/live site: /'
curl -sI "$P/api/plans?x=9" | grep -iE "cache|age|x-nf" 
ssh wabek-host 'date -u +%T; for f in /etc/apache2/logs/domlogs/db.webek.org* /etc/apache2/logs/domlogs/*/db.webek.org*; do [ -f $f ] && echo "$(basename $f) $(date -u -r $f +%T) $(tail -n 500 $f | awk "{print \$1}" | sort | uniq -c | sort -rn | head -8 | paste -sd" ")"; done; ss -Htn state established "( sport = :443 )" | wc -l' 2>/dev/null
