# Gives inbound official-number messages without a contact, whose sender Meta named only by id, their contact and conversation. Safe to run again.
. /etc/wabek-db/keys.env
podman exec -i -e PGPASSWORD=$PG_PASSWORD wabek-db-pg psql -h 127.0.0.1 -p 54322 -U supabase_admin -d postgres -qAtX -v ON_ERROR_STOP=1 2>&1 <<'SQL' | grep -v cgroups
ALTER TABLE public.contacts ADD COLUMN IF NOT EXISTS wa_user_id text;
CREATE INDEX IF NOT EXISTS contacts_wa_user_id_idx ON public.contacts (user_id, wa_user_id) WHERE wa_user_id IS NOT NULL;
NOTIFY pgrst, 'reload schema';
begin;
create temp table lost on commit drop as
with o as (select m.id, m.user_id, m.instance_id, m.created_at, decode(rpad(translate(substr(wa_message_id,7),'-_','+/'), (ceil(length(substr(wa_message_id,7))/4.0)*4)::int,'='),'base64') b
  from messages m where direction='inbound' and contact_id is null and channel='whatsapp' and wa_message_id like 'wamid.%'),
u as (select id, user_id, instance_id, created_at, encode(substring(b from 4 for get_byte(b,2)),'escape') uid from o)
select u.*, (select n.params->>'from' from notifications n where n.user_id=u.user_id and n.code='message_new' and n.link='/dashboard/chat' and n.created_at between u.created_at - interval '3 s' and u.created_at + interval '20 s' order by n.created_at limit 1) as name
from u where uid ~ '^[A-Z]{2}\.[A-Za-z0-9]+$';
insert into contacts (id, user_id, phone, name, tags, wa_user_id, created_at)
select uuid_generate_v4(), user_id, uid||'@lid', max(name), '{}', uid, min(created_at) from lost l
where not exists (select 1 from contacts c where c.user_id=l.user_id and (c.wa_user_id=l.uid or c.phone=l.uid||'@lid')) group by user_id, uid;
create temp table who on commit drop as select l.*, (select c.id from contacts c where c.user_id=l.user_id and (c.wa_user_id=l.uid or c.phone=l.uid||'@lid') order by (c.phone like '%@lid') limit 1) cid from lost l;
update messages m set contact_id=w.cid from who w where m.id=w.id;
insert into conversation_assignments (id, owner_id, contact_id, instance_id, status, last_message_at, last_activity)
select uuid_generate_v4(), user_id, cid, instance_id, 'open', max(created_at), max(created_at) from who w
where not exists (select 1 from conversation_assignments a where a.owner_id=w.user_id and a.contact_id=w.cid and a.instance_id=w.instance_id) group by 2,3,4;
update conversation_assignments a set last_message_at=x.t, status=case when a.status in ('resolved','pending') then 'open' else a.status end
from (select user_id,cid,instance_id,max(created_at) t from who group by 1,2,3) x where a.owner_id=x.user_id and a.contact_id=x.cid and a.instance_id=x.instance_id and coalesce(a.last_message_at,'-infinity')<x.t;
update notifications n set link='/dashboard/chat?contact='||w.cid from who w where n.user_id=w.user_id and n.code='message_new' and n.link='/dashboard/chat' and n.params->>'from'=w.name and n.created_at between w.created_at - interval '3 s' and w.created_at + interval '20 s';
select 'linked', left(uid,3), count(*), length(max(name)), max(name) like 'Av MeTo%' from who group by 2;
commit;
select 'now', left(c.wa_user_id,3), c.phone like '%@lid', c.name is not null, a.status, a.last_message_at, (select count(*) from messages m where m.contact_id=c.id) from contacts c join conversation_assignments a on a.contact_id=c.id where c.wa_user_id is not null;
select 'link', n.link like '%contact=%' from notifications n where n.id='3c14aa7f-453a-4e76-b2c1-b5b358d39bc8';
SQL
