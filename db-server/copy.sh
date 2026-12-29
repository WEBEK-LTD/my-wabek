#!/usr/bin/env bash
# Copies the current database and its files into the one on this server (replaces what
# is there). The source is only read, with a login that lasts five minutes and may not
# write (sealed in PAYLOAD). Refuses once this server's copy is the live one.
set -euo pipefail
export PODMAN_IGNORE_CGROUPSV1_WARNING=1; umask 077
ETC=/etc/wabek-db; DATA=/var/lib/wabek-db; B=$DATA/backup; NODE=/opt/wabek-node/bin/node; REF=ejfchiuhmdfldgcfyvnu
die() { echo "ERROR: $*"; exit 1; }
[ ! -e $ETC/live ] || die "this database is live: it is never overwritten"
. $ETC/keys.env; T0=$SECONDS
read -r SU SP < <(printf '%s' "$PAYLOAD" | base64 -d | openssl pkeyutl -decrypt -inkey $ETC/seal.pem -pkeyopt rsa_padding_mode:oaep; echo)
printf 'PGPASSWORD=%s\nPGSSLMODE=require\nPGCONNECT_TIMEOUT=20\n' "$SP" > $B/src.env; trap 'rm -f $B/src.env' EXIT
SRC="-h aws-1-eu-west-2.pooler.supabase.com -p 5432 -U $SU.$REF -d postgres"
IMG=docker.io/supabase/postgres:17.6.1.104; F=copy-$(date -u +%Y%m%d-%H%M%S).dump
# The pooler can need a moment before it knows the new password.
for i in 1 2 3 4 5 6; do podman run --rm --network=host --env-file $B/src.env --entrypoint psql $IMG $SRC -qAtXc 'select 1' >/dev/null 2>$B/login.err </dev/null && break; echo "login attempt $i: $(tail -1 $B/login.err | cut -c1-160)"; [ $i -lt 6 ] || die login; sleep 12; done; rm -f $B/login.err
podman run --rm --network=host --user 0 --env-file $B/src.env -v $B:/b --entrypoint pg_dump $IMG $SRC --role=supabase_read_only_user \
  -Fc -Z 6 --no-publications --no-subscriptions -n public -n backup_before_576 -n auth -n storage -f /b/$F || die "dump"
echo "dump: $(du -h $B/$F | cut -f1) in $((SECONDS-T0))s"

A="-h 127.0.0.1 -p 54322 -U supabase_admin -d postgres"
sql() { podman exec -i -e PGPASSWORD=$PG_PASSWORD wabek-db-pg psql $A -v ON_ERROR_STOP=1 -qAtX "$@"; }
pgr() { podman run --rm --network=host --user 0 -e PGPASSWORD=$PG_PASSWORD -e PGOPTIONS='-c statement_timeout=0 -c session_replication_role=replica' -v $B:/b --entrypoint pg_restore $IMG "$@"; }
T1=$SECONDS
systemctl stop wabek-db-rest
sql <<'X'
set client_min_messages=error;
drop schema if exists backup_before_576 cascade; drop schema public cascade;
create schema public authorization pg_database_owner; comment on schema public is 'standard public schema';
grant usage on schema public to public, anon, authenticated, service_role;
create extension if not exists btree_gist schema extensions; create extension if not exists pgcrypto schema extensions; create extension if not exists "uuid-ossp" schema extensions;
truncate auth.users, auth.identities cascade;
X
pgr -l /b/$F > $B/list
grep -vE ' SCHEMA - public | COMMENT - SCHEMA public ' $B/list | grep -vE '^[0-9]+; [0-9]+ [0-9]+ .* (auth|storage) ' | grep -vE ' SCHEMA - (auth|storage) | ACL - SCHEMA (auth|storage) ' > $B/list.app
pgr $A -j 8 -L /b/list.app /b/$F 2>&1 | tail -15 | cut -c1-400 || true
for t in users identities; do pgr $A -a -n auth -t $t /b/$F 2>&1 | tail -4 | cut -c1-400 || true; done
sql -c "truncate storage.buckets cascade" 2>/dev/null || sql -c "set session_replication_role=replica; delete from storage.objects; delete from storage.buckets"
pgr $A -a -n storage -t buckets /b/$F 2>&1 | tail -4 | cut -c1-400 || true
sql -c "analyze" ; echo "restore: $((SECONDS-T1))s"
systemctl start wabek-db-rest

# Files
pgr -a -n storage -t objects -f - /b/$F > $B/objects.sql
sq() { grep -E "^$1=" /etc/wabek-baileys.env | head -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }
OLD=$(sq SUPABASE_URL) OLDKEY=$(sq SUPABASE_SERVICE_KEY) KEY=$SERVICE_KEY $NODE - $B/objects.sql $B/dates.sql <<'X'
const fs = require('fs'), [src, out] = process.argv.slice(2)
const lines = fs.readFileSync(src, 'utf8').split('\n'), i = lines.findIndex(l => l.startsWith('COPY storage.objects'))
const cols = lines[i].match(/\(([^)]*)\)/)[1].split(', '), rows = []
for (let n = i + 1; lines[n] !== '\\.'; n++) rows.push(Object.fromEntries(lines[n].split('\t').map((v, k) => [cols[k], v === '\\N' ? null : v.replace(/\\\\/g, '\\')])))
const enc = p => p.split('/').map(encodeURIComponent).join('/'), q = s => `'${String(s).replace(/'/g, "''")}'`
let ok = 0, bytes = 0; const bad = [], dates = ['set session_replication_role=replica;']
async function one(o) {
  const m = JSON.parse(o.metadata || '{}'), at = `${o.bucket_id}/${enc(o.name)}`
  try {
    const r = await fetch(`${process.env.OLD}/storage/v1/object/authenticated/${at}`, { headers: { apikey: process.env.OLDKEY, authorization: `Bearer ${process.env.OLDKEY}` }, signal: AbortSignal.timeout(60000) })
    if (!r.ok) throw new Error('read ' + r.status)
    const body = Buffer.from(await r.arrayBuffer()); if (m.size != null && body.length !== +m.size) throw new Error('size')
    const w = await fetch(`http://127.0.0.1:54321/storage/v1/object/${at}`, { method: 'POST', body, headers: { apikey: process.env.KEY, authorization: `Bearer ${process.env.KEY}`, 'content-type': m.mimetype || 'application/octet-stream', 'cache-control': m.cacheControl || 'max-age=3600', 'x-upsert': 'true' } })
    if (!w.ok) throw new Error('write ' + w.status + ' ' + (await w.text()).slice(0, 120))
    const back = await fetch(`http://127.0.0.1:54321/storage/v1/object/authenticated/${at}`, { headers: { apikey: process.env.KEY, authorization: `Bearer ${process.env.KEY}` } })
    if (!Buffer.from(await back.arrayBuffer()).equals(body)) throw new Error('differs')
    ok++; bytes += body.length
    dates.push(`update storage.objects set created_at=${q(o.created_at)}, updated_at=${q(o.updated_at)} where bucket_id=${q(o.bucket_id)} and name=${q(o.name)};`)
  } catch (e) { bad.push(e.message) }
}
;(async () => { const left = [...rows]; await Promise.all(Array.from({ length: 6 }, async () => { while (left.length) await one(left.pop()) }))
  fs.writeFileSync(out, dates.join('\n')); console.log(`files: ${ok} of ${rows.length} identical, ${(bytes / 1048576).toFixed(1)} MB`, bad.slice(0, 5)) })()
X
sql < $B/dates.sql; rm -f $B/objects.sql $B/dates.sql $B/list $B/list.app
echo "counts $(sql -c "select json_build_object('tables',(select count(*) from pg_tables where schemaname='public'),'views',(select count(*) from pg_views where schemaname='public'),'functions',(select count(*) from pg_proc where pronamespace='public'::regnamespace),'indexes',(select count(*) from pg_indexes where schemaname='public'),'policies',(select count(*) from pg_policies where schemaname='public'),'triggers',(select count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid where not tgisinternal and c.relnamespace='public'::regnamespace),'constraints',(select count(*) from pg_constraint where connamespace='public'::regnamespace),'rls',(select count(*) from pg_class where relnamespace='public'::regnamespace and relrowsecurity),'grants',(select md5(string_agg(relname||coalesce(relacl::text,''),',' order by relname)) from pg_class where relnamespace='public'::regnamespace and relkind in ('r','v','S')),'fngrants',(select md5(string_agg(oid::regprocedure::text||coalesce(proacl::text,''),',' order by oid::regprocedure::text)) from pg_proc where pronamespace='public'::regnamespace),'fnbody',(select md5(string_agg(md5(prosrc),',' order by oid::regprocedure::text)) from pg_proc where pronamespace='public'::regnamespace),'size',pg_size_pretty(pg_database_size(current_database())))")"
sql -c "select format('select %L t, count(*) n from %I.%I', schemaname||'.'||tablename, schemaname, tablename) from pg_tables where schemaname in ('public','backup_before_576') or (schemaname='auth' and tablename in ('users','identities')) or (schemaname='storage' and tablename in ('buckets','objects'))" | paste -sd'~' | sed 's/~/ union all /g' > $B/c.sql
echo "ROWS $(sql -c "select json_object_agg(t,n) from ($(cat $B/c.sql)) x")"; rm -f $B/c.sql
echo "total $((SECONDS-T0))s"
