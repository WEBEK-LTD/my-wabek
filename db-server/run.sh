#!/usr/bin/env bash
# After a good backup its time is written where the site looks (lib/job-watch.ts). Runs both once.
set -euo pipefail; umask 077
cat > /usr/local/sbin/wabek-db-note <<'X'
#!/usr/bin/env bash
# wabek-db-note <job>: this job just ended well
set -euo pipefail; export PODMAN_IGNORE_CGROUPSV1_WARNING=1; case "$1" in db-backup|db-backup-offsite) ;; *) exit 2;; esac; . /etc/wabek-db/keys.env
podman exec -e PGPASSWORD=$PG_PASSWORD wabek-db-pg psql -h 127.0.0.1 -p 54322 -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -qAtXc "insert into public.system_settings(key,value,updated_at) values ('job_ok_$1', jsonb_build_object('at', to_char(now() at time zone 'utc','YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"')), now()) on conflict (key) do update set value=excluded.value, updated_at=excluded.updated_at"
X
chmod 700 /usr/local/sbin/wabek-db-note
for p in backup:db-backup offsite:db-backup-offsite; do f=/usr/local/sbin/wabek-db-${p%%:*}; grep -q wabek-db-note $f || echo "/usr/local/sbin/wabek-db-note ${p##*:}" >> $f; bash -n $f; tail -1 $f; done
for u in backup offsite; do systemctl start wabek-db-$u && echo "$u: $(systemctl show -p Result --value wabek-db-$u)"; done
. /etc/wabek-db/keys.env; podman exec -e PGPASSWORD=$PG_PASSWORD wabek-db-pg psql -h 127.0.0.1 -p 54322 -U supabase_admin -d postgres -qAtXc "select key, value, updated_at from system_settings where key like 'job_ok_%' order by 1"
# a failing backup must not leave a note: the same script with a database that does not exist
sed 's/-d postgres -Fc/-d no_such_database -Fc/; s#/var/lib/wabek-db;#/var/lib/wabek-db;#; s#B=$D/backup#B=/tmp/wabek-failtest#; s#/usr/local/sbin/wabek-db-note.*#echo NOTED#' /usr/local/sbin/wabek-db-backup > /tmp/wabek-failtest.sh; bash /tmp/wabek-failtest.sh >/tmp/wabek-failtest.log 2>&1 && echo "failed backup: ENDED WELL" || echo "failed backup: stopped, note written: $(grep -c NOTED /tmp/wabek-failtest.log || true)"; rm -rf /tmp/wabek-failtest /tmp/wabek-failtest.sh /tmp/wabek-failtest.log
