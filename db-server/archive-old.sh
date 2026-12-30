#!/usr/bin/env bash
# backup_before_576: into a file that is kept, proven by a real restore, and only then removed from the live database.
set -euo pipefail; umask 077; export PODMAN_IGNORE_CGROUPSV1_WARNING=1; . /etc/wabek-db/keys.env
sql() { podman exec -i -e PGPASSWORD=$PG_PASSWORD wabek-db-pg psql -h 127.0.0.1 -p 54322 -U supabase_admin -v ON_ERROR_STOP=1 -qAtX "$@"; }
A=/var/lib/wabek-db/backup/keep; mkdir -p $A; F=$A/backup_before_576.dump
C="select count(*)||' tables, '||coalesce(sum((xpath('/row/c/text()', query_to_xml(format('select count(*) c from %I.%I', schemaname, tablename), false, true, '')))[1]::text::bigint),0)||' rows' from pg_tables where schemaname='backup_before_576'"
H=$(sql -d postgres -c "$C"); echo "live: $H, size before $(sql -d postgres -c "select pg_size_pretty(pg_database_size('postgres'))")"
echo "things outside that use it: $(sql -d postgres -c "select count(*) from pg_depend d join pg_class r on r.oid=d.refobjid join pg_namespace n on n.oid=r.relnamespace and n.nspname='backup_before_576' join pg_class c on c.oid=d.objid join pg_namespace m on m.oid=c.relnamespace and m.nspname not in ('backup_before_576','pg_toast')")"
podman exec -e PGPASSWORD=$PG_PASSWORD wabek-db-pg pg_dump -h 127.0.0.1 -p 54322 -U supabase_admin -d postgres -Fc -Z 9 -n backup_before_576 > $F.tmp; mv $F.tmp $F; ls -lh $F | awk '{print "archive:",$5}'
sql -d postgres -c "set client_min_messages=error" -c "drop database if exists restore_check with (force)" -c "create database restore_check template template0"
sql -d restore_check -c "create schema extensions; create extension btree_gist schema extensions; create extension pgcrypto schema extensions; create extension \"uuid-ossp\" schema extensions"
podman exec -i -e PGPASSWORD=$PG_PASSWORD wabek-db-pg pg_restore -h 127.0.0.1 -p 54322 -U supabase_admin -d restore_check --no-acl < $F 2>&1 | grep "error" | cut -c1-160 | sort | uniq -c | head -4 || true
R=$(sql -d restore_check -c "$C"); echo "archive restored: $R"; sql -d postgres -c "drop database restore_check with (force)"
[ "$R" = "$H" ] || { echo "NOT THE SAME: nothing removed"; exit 1; }
if [ "${REMOVE:-1}" = 1 ]; then
  P="select count(*)||' tables' from pg_tables where schemaname='public'"; B=$(sql -d postgres -c "$P")
  sed -i 's/ -n backup_before_576//' /usr/local/sbin/wabek-db-backup /usr/local/sbin/wabek-db-offsite; grep -c backup_before_576 /usr/local/sbin/wabek-db-backup /usr/local/sbin/wabek-db-offsite || true
  sql -d postgres -c "set lock_timeout='5s'" -c "drop schema backup_before_576 cascade" 2>&1 | grep -v NOTICE | head -3 || true
  echo "removed: $(sql -d postgres -c "select count(*)=0 from pg_namespace where nspname='backup_before_576'"), public $B → $(sql -d postgres -c "$P"), size now $(sql -d postgres -c "select pg_size_pretty(pg_database_size('postgres'))")"
  # the archive travels with the files to the outside copy
  grep -q "backup/keep" /usr/local/sbin/wabek-db-offsite || sed -i 's#--tag files $D/storage#--tag files $D/storage $D/backup/keep#' /usr/local/sbin/wabek-db-offsite
  systemctl start wabek-db-backup && systemctl start wabek-db-offsite; journalctl -u wabek-db-backup -u wabek-db-offsite --since -5min --no-pager -o cat | grep -E "^backup |off-site:" | tail -2
fi
