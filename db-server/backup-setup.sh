#!/usr/bin/env bash
# Backups of the WABEK database on this server: every six hours, kept 14 days, plus one a
# week kept 3 months. Ends with a real restore of the newest one into a scratch database.
set -euo pipefail
export PODMAN_IGNORE_CGROUPSV1_WARNING=1; umask 077
cat > /usr/local/sbin/wabek-db-backup <<'X'
#!/usr/bin/env bash
# One backup: the database (pg_dump), the files and the settings. Files: /var/lib/wabek-db/backup
set -euo pipefail
export PODMAN_IGNORE_CGROUPSV1_WARNING=1; umask 077
D=/var/lib/wabek-db; B=$D/backup; . /etc/wabek-db/keys.env; N=$(date -u +%Y%m%d-%H%M); mkdir -p $B/db $B/files $B/weekly
podman exec -e PGPASSWORD=$PG_PASSWORD wabek-db-pg pg_dump -h 127.0.0.1 -p 54322 -U supabase_admin -d postgres -Fc -Z 6 -n public -n backup_before_576 -n auth -n storage > $B/db/$N.tmp
podman exec -i wabek-db-pg pg_restore -l < $B/db/$N.tmp > /dev/null   # readable to the end of its list
[ "$(stat -c %s $B/db/$N.tmp)" -gt 1000000 ] || { echo "backup too small"; exit 1; }
mv $B/db/$N.tmp $B/db/$N.dump
L=$(ls -1d $B/files/*/ 2>/dev/null | tail -1 || true)
rsync -a --delete ${L:+--link-dest="$L"} $D/storage/ $B/files/$N/
tar -czf $B/settings.tgz -C / etc/wabek-db etc/containers/systemd
[ "$(date -u +%u)" = 7 ] && [ -z "$(find $B/weekly -name '*.dump' -mtime -5)" ] && ln $B/db/$N.dump $B/weekly/$N.dump
find $B/db -name '*.dump' -mtime +14 -delete; find $B/db -name '*.tmp' -mmin +600 -delete; find $B/weekly -name '*.dump' -mtime +92 -delete
find $B/files -mindepth 1 -maxdepth 1 -type d -mtime +14 -exec rm -rf {} +
echo "backup $N: $(du -h $B/db/$N.dump | cut -f1), files $(find $B/files/$N -type f | wc -l)"
X
sed -i 's/^\(\[ "$(date -u +%u)" = 7 \].*\)$/\1 || true/' /usr/local/sbin/wabek-db-backup; chmod 700 /usr/local/sbin/wabek-db-backup
printf '[Unit]\nDescription=WABEK database backup\n[Service]\nType=oneshot\nExecStart=/usr/local/sbin/wabek-db-backup\nNice=10\nIOSchedulingClass=idle\n' > /etc/systemd/system/wabek-db-backup.service
printf '[Unit]\nDescription=WABEK database backup every six hours\n[Timer]\nOnCalendar=*-*-* 01,07,13,19:23:00\nPersistent=true\n[Install]\nWantedBy=timers.target\n' > /etc/systemd/system/wabek-db-backup.timer
systemctl daemon-reload; systemctl enable -q --now wabek-db-backup.timer
systemctl start wabek-db-backup.service || { journalctl -u wabek-db-backup -n 20 --no-pager -o cat; exit 1; }
journalctl -u wabek-db-backup -n 6 --no-pager -o cat | grep backup
. /etc/wabek-db/keys.env; F=$(ls -1 /var/lib/wabek-db/backup/db/*.dump | tail -1)
sql() { podman exec -i -e PGPASSWORD=$PG_PASSWORD wabek-db-pg psql -h 127.0.0.1 -p 54322 -U supabase_admin -v ON_ERROR_STOP=1 -qAtX "$@"; }
sql -d postgres -c "set client_min_messages=error" -c "drop database if exists restore_check with (force)" -c "create database restore_check template template0"
sql -d restore_check -c "create schema extensions; create schema backup_before_576; create extension btree_gist schema extensions; create extension pgcrypto schema extensions; create extension \"uuid-ossp\" schema extensions; drop schema public cascade; create schema public authorization pg_database_owner"
podman exec -i -e PGPASSWORD=$PG_PASSWORD wabek-db-pg pg_restore -h 127.0.0.1 -p 54322 -U supabase_admin -d restore_check -n public -n backup_before_576 --no-acl < $F > /tmp/wabek-restore.log 2>&1 || true
grep "^pg_restore: error" /tmp/wabek-restore.log | cut -c1-200 | sort | uniq -c | head -5 || true; rm -f /tmp/wabek-restore.log
C="select count(*)||' tables, '||coalesce(sum((xpath('/row/c/text()', query_to_xml(format('select count(*) c from %I.%I', schemaname, tablename), false, true, '')))[1]::text::bigint),0)||' rows' from pg_tables where schemaname='public'"
echo "restored: $(sql -d restore_check -c "$C")"; echo "database: $(sql -d postgres -c "$C")"
sql -d postgres -c "drop database restore_check with (force)"
systemctl list-timers wabek-db-backup.timer --no-pager | sed -n 2p; du -sh /var/lib/wabek-db/backup | cut -f1
