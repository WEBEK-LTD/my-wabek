#!/usr/bin/env bash
# After the switch (read only): is the new database being written, by the site and by the QR server?
. /etc/wabek-db/keys.env; export PODMAN_IGNORE_CGROUPSV1_WARNING=1
sql() { podman exec -i -e PGPASSWORD=$PG_PASSWORD wabek-db-pg psql -h 127.0.0.1 -p 54322 -U supabase_admin -d postgres -qAtX -c "$1"; }
date -u +%T
echo "cron marks: $(sql "select string_agg(key||' '||to_char(updated_at,'HH24:MI:SS'),', ') from (select key,updated_at from system_settings order by updated_at desc limit 8) x")"
H=(-H "apikey: $SERVICE_KEY" -H "Authorization: Bearer $SERVICE_KEY"); U=https://db.webek.org/storage/v1/object
echo "file: up $(curl -s -m 20 -o /dev/null -w '%{http_code}' -X POST "${H[@]}" -H 'content-type: text/plain' -d hello $U/wa-media/check/a.txt) open $(curl -s -m 20 $U/public/wa-media/check/a.txt) delete $(curl -s -m 20 -o /dev/null -w '%{http_code}' -X DELETE "${H[@]}" $U/wa-media/check/a.txt)"
T=$(tail -n 4000 /etc/apache2/logs/domlogs/db.webek.org-ssl_log); echo "answers: $(awk '{print $9}' <<<"$T" | sort | uniq -c | sort -rn | head -8 | paste -sd' ')"
grep -E '" (4[0-9][0-9]|5[0-9][0-9]) ' <<<"$T" | grep -E 'supabase|postgrest' | sed -E 's/[0-9a-f-]{36}/<id>/g' | awk '{print $6,$7,$9}' | cut -c1-150 | sort | uniq -c | sort -rn | head -8
echo "tables written since the copy:"; echo "select c.relname from pg_class c" >/dev/null
sql "select relname||' +'||n_tup_ins||' ~'||n_tup_upd||' -'||n_tup_del from pg_stat_user_tables where schemaname='public' and (last_autoanalyze is not null or n_tup_upd+n_tup_del>0) order by n_tup_upd+n_tup_del desc limit 16"
W="created_at > '2026-12-29 22:59:51+00'"
echo "messages since the switch: $(sql "select string_agg(d||' '||status||' '||type||' x'||n||' last '||t, ', ') from (select direction d,status,type,count(*) n,to_char(max(created_at),'HH24:MI:SS') t from messages where $W group by 1,2,3) x")"
echo "sign-ins and events since: $(sql "select string_agg(action||' x'||n||' last '||t, ', ') from (select action,count(*) n,to_char(max(created_at),'HH24:MI:SS') t from system_logs where $W group by 1) x")"
echo "newest messages: $(sql "select string_agg(direction||' '||status||' '||to_char(created_at,'HH24:MI:SS'),', ') from (select * from messages order by created_at desc limit 4) x")"
echo "numbers: $(sql "select string_agg(instance_type||'='||status||' x'||n, ', ') from (select instance_type,status,count(*) n from whatsapp_instances group by 1,2) x")"
echo "newest cron/system rows: $(sql "select string_agg(action||' '||to_char(created_at,'HH24:MI:SS'),', ') from (select * from system_logs order by created_at desc limit 4) x")"
echo "sessions saved: $(sql "select string_agg(to_char(updated_at,'HH24:MI:SS'),', ') from wa_sessions")"
f=/etc/apache2/logs/domlogs/db.webek.org-ssl_log
journalctl -u wabek-db-rest -u wabek-db-gw -u wabek-db-storage -u wabek-db-long --since -15min --no-pager -o cat | grep -iE '"level":"?(error|50)|error|refused' | cut -c1-220 | sort | uniq -c | sort -rn | head -6
journalctl -u wabek-db-pg --since -15min --no-pager -o cat | grep -E "ERROR|FATAL" | sed -E 's/^.*(ERROR|FATAL)/\1/' | cut -c1-200 | sort | uniq -c | sort -rn | head -8
journalctl -u wabek-baileys --since -10min --no-pager -o cat | grep -iE "connected|backup|fail|error|event" | sed -E 's/[0-9]{8,}/<n>/g' | cut -c1-170 | sort | uniq -c | sort -rn | head -12
