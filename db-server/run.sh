. /etc/wabek-db/keys.env
q() { podman exec -i -e PGPASSWORD=$PG_PASSWORD wabek-db-pg psql -h 127.0.0.1 -p 54322 -U supabase_admin -d postgres -qAtX -c "$1"; }
echo "orphans with a user id in the wamid:"
q "with o as (select id,user_id,instance_id,created_at,type,encode(substring(decode(rpad(translate(substr(wa_message_id,7),'-_','+/'), (ceil(length(substr(wa_message_id,7))/4.0)*4)::int,'='),'base64') from 4 for 24),'escape') d from messages where direction='inbound' and contact_id is null and wa_message_id like 'wamid.%') select id,left(user_id::text,8),left(instance_id::text,8),created_at,type,left(d,3) from o where d ~ '^[A-Z]{2}\.' order by created_at"
echo "notification:"; q "select id, code, link, is_read, left(title,3)||'…'||length(title), (params is not null), case when title ilike '%TR.%' or title like '%@%' then 'has id' else '' end from notifications where user_id='f5d4cb65-8fa9-4484-8c6b-425ca2d7f6e2' and created_at between '2026-12-30 20:06:50' and '2026-12-30 20:07:30'"
q "select k from notifications n, jsonb_object_keys(coalesce(n.params,'{}'::jsonb)) k where user_id='f5d4cb65-8fa9-4484-8c6b-425ca2d7f6e2' and n.created_at between '2026-12-30 20:06:50' and '2026-12-30 20:07:30'"
echo "conversation columns:"; q "select column_name||' '||is_nullable||' '||coalesce(column_default,'') from information_schema.columns where table_name='conversation_assignments' and table_schema='public'"
q "select exists(select 1 from information_schema.columns where table_name='contacts' and column_name='wa_user_id')"
