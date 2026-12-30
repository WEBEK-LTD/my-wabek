#!/usr/bin/env bash
# Read only: inbound messages with no customer, and how the notification named the sender.
. /etc/wabek-db/keys.env; export PODMAN_IGNORE_CGROUPSV1_WARNING=1
sql() { podman exec -i -e PGPASSWORD=$PG_PASSWORD wabek-db-pg psql -h 127.0.0.1 -p 54322 -U supabase_admin -d postgres -qAtX -c "$1"; }
echo "== orphans by month and channel"; sql "select to_char(created_at,'YYYY-MM'),channel,direction,count(*),count(distinct user_id) from messages where contact_id is null group by 1,2,3 order by 1 desc,4 desc limit 20"
echo "== shape of the newest ones"; sql "select to_char(created_at,'MM-DD HH24:MI:SS'),left(user_id::text,8),direction,type,length(from_number),regexp_replace(coalesce(from_number,'NULL'),'[0-9]','9','g'),regexp_replace(coalesce(to_number,'NULL'),'[0-9]','9','g'),(select string_agg(k,',') from jsonb_object_keys(meta) k) from messages where contact_id is null and direction='inbound' order by created_at desc limit 12"
echo "== columns"; sql "select string_agg(column_name,',') from information_schema.columns where table_name='messages' and table_schema='public'"
sql "select string_agg(column_name||case when is_nullable='NO' then '!' else '' end,',') from information_schema.columns where table_name='contacts' and table_schema='public'"
sql "select string_agg(column_name,',') from information_schema.columns where table_name='notifications' and table_schema='public'"
echo "== limits"; sql "select conname,pg_get_constraintdef(oid) from pg_constraint where conrelid='public.contacts'::regclass"; sql "select tgname from pg_trigger where tgrelid='public.contacts'::regclass and not tgisinternal"
echo "== contacts of the owner"; sql "select count(*),to_char(max(created_at),'MM-DD HH24:MI:SS') from contacts where user_id='f5d4cb65-8fa9-4484-8c6b-425ca2d7f6e2'"
sql "select to_char(max(created_at),'MM-DD HH24:MI:SS') from contacts"
f=/etc/apache2/logs/domlogs/db.webek.org-ssl_log; echo "== requests at that moment"; grep "30/Dec/2026:2[0-3]:0[67]:5[789]\|30/Dec/2026:2[0-3]:07:0[0-3]" $f | grep -E "contacts|conversation_assign|messages" | sed -E 's/[0-9a-f]{8}-[0-9a-f-]{27}/<id>/g; s/[0-9]{9,}/<n>/g' | awk '{print $4,$6,$7,$9}' | cut -c1-260 | head -30
