#!/usr/bin/env bash
# Rehearsal on the trial database: every write through the API is answered with 503 and allowed again, reading goes on.
set -uo pipefail
[ ! -e /etc/wabek-db/live ] || { echo "live: not tested here"; exit 1; }
. /etc/wabek-db/keys.env; export PODMAN_IGNORE_CGROUPSV1_WARNING=1
sql() { podman exec -i -e PGPASSWORD=$PG_PASSWORD wabek-db-pg psql -h 127.0.0.1 -p 54322 -U postgres -d postgres -v ON_ERROR_STOP=1 -qAtX -c "$1"; }
H=(-H "apikey: $SERVICE_KEY" -H "Authorization: Bearer $SERVICE_KEY" -H 'content-type: application/json'); G=http://127.0.0.1:54321/rest/v1
U=f5d4cb65-8fa9-4484-8c6b-425ca2d7f6e2; c() { curl -s -m 20 -o /dev/null -w '%{http_code}' "${H[@]}" "$@"; }
n() { sql "select count(*) from contacts where phone='000000000003'"; }
try() { echo "$1: read $(c "$G/users?select=id&limit=1") add $(c -X POST -d "{\"user_id\":\"$U\",\"phone\":\"000000000003\",\"name\":\"t\"}" $G/contacts) (rows $(n)) change $(c -X PATCH -d '{"name":"x"}' "$G/contacts?phone=eq.000000000003") delete $(c -X DELETE "$G/contacts?phone=eq.000000000003") (rows $(n))"; }
try before
sql "create function public.wabek_hold_writes() returns void language plpgsql set search_path='' as \$\$ begin if coalesce(current_setting('request.method', true),'GET') not in ('GET','HEAD') then raise sqlstate 'PT503' using message='Moving to the new server, try again in a few minutes'; end if; end \$\$; revoke all on function public.wabek_hold_writes() from public, anon, authenticated; grant execute on function public.wabek_hold_writes() to service_role"
S0=$(date +%s%N); sql "alter role authenticator set pgrst.db_pre_request='public.wabek_hold_writes'" 2>&1 | head -3 || true
sql "notify pgrst, 'reload config'"; sleep 3; try held; curl -s -m 9 "${H[@]}" -X POST -d '{}' $G/contacts; echo
sql "alter role authenticator reset pgrst.db_pre_request" 2>&1 | head -3; sql "notify pgrst, 'reload config'"; sleep 3; sql "drop function public.wabek_hold_writes()"; try released
echo "role settings: $(sql "select rolconfig from pg_roles where rolname='authenticator'")"
