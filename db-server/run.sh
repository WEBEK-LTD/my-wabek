#!/usr/bin/env bash
# After the switch (read only): is the new database being written, by the site and by the QR server?
. /etc/wabek-db/keys.env; export PODMAN_IGNORE_CGROUPSV1_WARNING=1
sql() { podman exec -i -e PGPASSWORD=$PG_PASSWORD wabek-db-pg psql -h 127.0.0.1 -p 54322 -U supabase_admin -d postgres -qAtX -c "$1"; }
date -u +%T
echo "tables written since the copy:"; echo "select c.relname from pg_class c" >/dev/null
sql "select relname||' +'||n_tup_ins||' ~'||n_tup_upd||' -'||n_tup_del from pg_stat_user_tables where schemaname='public' and (last_autoanalyze is not null or n_tup_upd+n_tup_del>0) order by n_tup_upd+n_tup_del desc limit 16"
echo "newest messages: $(sql "select string_agg(direction||' '||status||' '||to_char(created_at,'HH24:MI:SS'),', ') from (select * from messages order by created_at desc limit 4) x")"
echo "numbers: $(sql "select string_agg(instance_type||'='||status||' x'||n, ', ') from (select instance_type,status,count(*) n from whatsapp_instances group by 1,2) x")"
echo "newest cron/system rows: $(sql "select string_agg(action||' '||to_char(created_at,'HH24:MI:SS'),', ') from (select * from system_logs order by created_at desc limit 4) x")"
echo "sessions saved: $(sql "select string_agg(to_char(updated_at,'HH24:MI:SS'),', ') from wa_sessions")"
f=/etc/apache2/logs/domlogs/db.webek.org-ssl_log
journalctl -u wabek-db-rest -u wabek-db-gw -u wabek-db-storage -u wabek-db-long --since -15min --no-pager -o cat | grep -iE '"level":"?(error|50)|error|refused' | cut -c1-220 | sort | uniq -c | sort -rn | head -6
journalctl -u wabek-db-pg --since -15min --no-pager -o cat | grep -E "ERROR|FATAL" | sed -E 's/^.*(ERROR|FATAL)/\1/' | cut -c1-200 | sort | uniq -c | sort -rn | head -8
journalctl -u wabek-baileys --since -10min --no-pager -o cat | grep -iE "connected|backup|fail|error|event" | sed -E 's/[0-9]{8,}/<n>/g' | cut -c1-170 | sort | uniq -c | sort -rn | head -12
