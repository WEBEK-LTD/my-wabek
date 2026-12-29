#!/usr/bin/env bash
# After a copy: file links of the old address become links of this server, then each one is opened.
set -euo pipefail
[ ! -e /etc/wabek-db/live ] || { echo "live: not changed here"; exit 1; }
. /etc/wabek-db/keys.env; export PODMAN_IGNORE_CGROUPSV1_WARNING=1; umask 077
OLD=https://ejfchiuhmdfldgcfyvnu.supabase.co; NEW=https://db.webek.org
sql() { podman exec -i -e PGPASSWORD=$PG_PASSWORD wabek-db-pg psql -h 127.0.0.1 -p 54322 -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -qAtX "$@"; }
cols="from information_schema.columns c join pg_tables t on t.schemaname='public' and t.tablename=c.table_name where c.table_schema='public' and c.data_type in ('text','jsonb','json','character varying','ARRAY')"
find_() { echo "select format('select %L, count(*) from public.%I where %I::text like %L having count(*)>0', c.table_name||'.'||c.column_name, c.table_name, c.column_name, '%$1%') $cols \\gexec" | sql; }
O=ejfchiuhmdfldgcfyvnu.supabase.co
echo "before:"; find_ $O
echo "set session_replication_role=replica; select format('update public.%I set %I = replace(%I::text, %L, %L)::%s where %I::text like %L', c.table_name, c.column_name, c.column_name, '$OLD', '$NEW', case when c.data_type='ARRAY' then substr(c.udt_name,2)||'[]' else c.data_type end, c.column_name, '%$OLD%') $cols \\gexec" | sql
echo "still the old address:"; find_ $O; echo "(end)"
echo "select format('select (regexp_matches(%I::text, %L, %L))[1] from public.%I', c.column_name, 'https://db\\.webek\\.org/[^\"\\s\\\\,}]+', 'g', c.table_name) $cols and c.table_name||'.'||c.column_name in ('messages.media_url','wa_group_messages.media_url') \\gexec" | sql | sort -u > /tmp/wabek-links
xargs -P 8 -I{} curl -s -m 30 -o /dev/null -w '%{http_code}\n' {} < /tmp/wabek-links | sort | uniq -c | sed 's/^/opened: /'; rm -f /tmp/wabek-links
