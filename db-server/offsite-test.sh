#!/usr/bin/env bash
# The off-site copy, used as if this server's own backups were gone: download, decrypt, restore, compare. The live database is only read.
set -euo pipefail; umask 077; export PODMAN_IGNORE_CGROUPSV1_WARNING=1 RESTIC_CACHE_DIR=/tmp/wabek-offsite-test/cache
W=/tmp/wabek-offsite-test; [ ! -e $W ] || { echo "$W exists"; exit 1; }; mkdir $W; trap 'rm -rf /tmp/wabek-offsite-test' EXIT
set -a; . /etc/wabek-db/offsite.env; set +a; . /etc/wabek-db/keys.env; export REPO=$W/none
echo "without a key: $(curl -s -m 15 -o /dev/null -w '%{http_code}' $OFF_URL/storage/v1/object/public/$OFF_BUCKET/config) $(curl -s -m 15 -o /dev/null -w '%{http_code}' $OFF_URL/storage/v1/object/$OFF_BUCKET/config)"
/opt/wabek-node/bin/node /opt/wabek-db/mirror.js pull $W/repo
r() { restic -q -r $W/repo --password-file /etc/wabek-db/offsite.password "$@"; }
echo wrong > $W/bad; restic -q -r $W/repo --password-file $W/bad snapshots >/dev/null 2>&1 && echo "OPENS WITH A WRONG PASSWORD" || echo "wrong password: refused"
r check --read-data && echo "every byte checked"
r dump --tag db latest /wabek.dump > $W/db.dump; r restore latest --tag files --target $W/out
echo "files: $(find $W/out/var/lib/wabek-db/storage -type f | wc -l) restored, $(find /var/lib/wabek-db/storage -type f | wc -l) here, different: $(diff -rq $W/out/var/lib/wabek-db/storage /var/lib/wabek-db/storage | wc -l)"; echo "settings: $(ls $W/out/etc/wabek-db | wc -l) files, password inside: $(ls $W/out/etc/wabek-db | grep -c offsite.password || true)"
sql() { podman exec -i -e PGPASSWORD=$PG_PASSWORD wabek-db-pg psql -h 127.0.0.1 -p 54322 -U supabase_admin -v ON_ERROR_STOP=1 -qAtX "$@"; }
sql -d postgres -c "set client_min_messages=error" -c "drop database if exists restore_check with (force)" -c "create database restore_check template template0"
sql -d restore_check -c "create schema extensions; create schema backup_before_576; create extension btree_gist schema extensions; create extension pgcrypto schema extensions; create extension \"uuid-ossp\" schema extensions; drop schema public cascade; create schema public authorization pg_database_owner"
podman exec -i -e PGPASSWORD=$PG_PASSWORD wabek-db-pg pg_restore -h 127.0.0.1 -p 54322 -U supabase_admin -d restore_check -n public -n backup_before_576 --no-acl < $W/db.dump > $W/log 2>&1 || true
grep "^pg_restore: error" $W/log | cut -c1-200 | sort | uniq -c | head -5 || true
C="select count(*)||' tables, '||coalesce(sum((xpath('/row/c/text()', query_to_xml(format('select count(*) c from %I.%I', schemaname, tablename), false, true, '')))[1]::text::bigint),0)||' rows' from pg_tables where schemaname='public'"
echo "restored: $(sql -d restore_check -c "$C")"; echo "database: $(sql -d postgres -c "$C")"; sql -d postgres -c "drop database restore_check with (force)"
systemctl start wabek-db-offsite; echo "second day: $(journalctl -u wabek-db-offsite --since -2min --no-pager -o cat | grep off-site: | tail -1)"
echo "messages since the switch: $(sql -d postgres -c "select count(*) from messages where created_at > '2026-12-29 22:59:51+00'")"
for n in pg rest auth storage gw long; do printf '%s ' "$n=$(systemctl is-active wabek-db-$n)"; done; echo
