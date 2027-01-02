#!/bin/bash
# After migration 578: does saving work as the app's role, and is anything failing? Counts only; the change is rolled back.
. /etc/wabek-db/keys.env
q() { podman exec -i -e PGPASSWORD=$PG_PASSWORD wabek-db-pg psql -h 127.0.0.1 -p 54322 -U supabase_admin -d postgres -qAt "$@" 2>&1 | grep -v cgroups; }
q <<'SQL'
begin; set local role service_role;
with c as (select id from conversation_assignments where status<>'resolved' limit 1)
update conversation_assignments a set status='resolved' from c where a.id=c.id returning 'trigger sets time', a.ai_resumed_at is not null;
rollback;
select 'ai settings', is_enabled, staff_wait_minutes, count(*), max(updated_at) from ai_settings group by 1,2,3;
select 'held back', count(*) from conversation_assignments where ai_resumed_at is not null;
SQL
