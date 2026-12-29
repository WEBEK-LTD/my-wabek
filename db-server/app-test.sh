#!/usr/bin/env bash
# on-runner
# Builds the site and opens its pages and read-only API routes against the database on the
# server, through an SSH tunnel. The site runs as a user that can reach nothing but this
# machine, so nothing can be sent to anyone.
set -euo pipefail
cd "$GITHUB_WORKSPACE"
K=$(ssh wabek-host 'cat /etc/wabek-db/keys.env' 2>/dev/null); get() { grep "^$1=" <<<"$K" | cut -d= -f2-; }
ssh -fN -L 127.0.0.1:54321:127.0.0.1:54321 wabek-host 2>/dev/null
export NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 NEXT_PUBLIC_SUPABASE_ANON_KEY=$(get ANON_KEY) SUPABASE_SERVICE_ROLE_KEY=$(get SERVICE_KEY)
export JWT_SECRET=$(openssl rand -hex 32) CRON_SECRET=$(openssl rand -hex 16) NEXT_PUBLIC_APP_URL=http://127.0.0.1:3000 NEXT_TELEMETRY_DISABLED=1 NODE_OPTIONS=--max-old-space-size=6144
echo "tunnel: $(curl -s -o /dev/null -w '%{http_code} %{time_total}s' -H "apikey: $SUPABASE_SERVICE_ROLE_KEY" -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" "$NEXT_PUBLIC_SUPABASE_URL/rest/v1/users?select=id&limit=1")"
ssh wabek-host '. /etc/wabek-db/keys.env; PODMAN_IGNORE_CGROUPSV1_WARNING=1 podman exec -i -e PGPASSWORD=$PG_PASSWORD wabek-db-pg psql -h 127.0.0.1 -p 54322 -U supabase_admin -d postgres -qAtX' 2>/dev/null <<'X' | sed 's/^/link: /'
select format('select %L, count(*) from public.%I where %I::text like %L having count(*)>0', c.table_name||'.'||c.column_name, c.table_name, c.column_name, '%ejfchiuhmdfldgcfyvnu.supabase.co%') from information_schema.columns c join pg_tables t on t.schemaname='public' and t.tablename=c.table_name where c.table_schema='public' and c.data_type in ('text','jsonb','json','character varying','ARRAY')
\gexec
X
(npm ci --no-audit --no-fund --loglevel=error && npm run build) > /tmp/build.log 2>&1 || { tail -40 /tmp/build.log; exit 1; }
echo "build ok"
node scripts/check-deploy.mjs > /tmp/check.log 2>&1 || true; grep -iE "missing|fail|error" /tmp/check.log | grep -iE "column|table|function|migration|index|sql" | head -10 | sed 's/^/schema: /'; tail -3 /tmp/check.log | cut -c1-200
sudo useradd -m apptest; sudo iptables -I OUTPUT ! -o lo -m owner --uid-owner apptest -j REJECT; sudo ip6tables -I OUTPUT ! -o lo -m owner --uid-owner apptest -j REJECT
chmod o+x /home/runner; chmod -R o+rX .; sudo chown -R apptest .next
sudo -u apptest --preserve-env=NEXT_PUBLIC_SUPABASE_URL,NEXT_PUBLIC_SUPABASE_ANON_KEY,SUPABASE_SERVICE_ROLE_KEY,JWT_SECRET,CRON_SECRET,NEXT_PUBLIC_APP_URL,NEXT_TELEMETRY_DISABLED "$(command -v node)" node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3000 > /tmp/app.log 2>&1 &
for i in $(seq 1 40); do curl -s -o /dev/null http://127.0.0.1:3000/robots.txt && break; sleep 1; done
sudo -u apptest curl -s -m 5 -o /dev/null https://example.com && { echo "outside is reachable: stop"; exit 1; } || echo "outside: closed"
cat > /tmp/t.mjs <<'X'
import fs from 'fs'; import path from 'path'; import { createRequire } from 'module'
const { SignJWT } = await import(createRequire(process.cwd() + '/x.js').resolve('jose').replace('/node/cjs/', '/node/esm/').replace('.cjs', '.js')).catch(() => import(process.cwd() + '/node_modules/jose/dist/webapi/index.js'))
const B = 'http://127.0.0.1:3000', id = 'f5d4cb65-8fa9-4484-8c6b-425ca2d7f6e2', D = process.env.NEXT_PUBLIC_SUPABASE_URL, H = { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY, authorization: 'Bearer ' + process.env.SUPABASE_SERVICE_ROLE_KEY }
const [u] = await (await fetch(`${D}/rest/v1/users?id=eq.${id}&select=email`, { headers: H })).json()
const token = await new SignJWT({ userId: id, email: u.email, role: 'admin', tv: 0 }).setProtectedHeader({ alg: 'HS256' }).setIssuedAt().setExpirationTime('1h').sign(new TextEncoder().encode(process.env.JWT_SECRET))
const files = (d, o = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); e.isDirectory() ? files(p, o) : /\.tsx?$/.test(e.name) && o.push(p) } return o }
const all = files('pages').map(f => '/' + f.slice(6).replace(/\.tsx?$/, '').replace(/(^|\/)index$/, '')).filter(p => !/\[|^\/_|^\/(404|500)/.test(p))
const skip = /\/(cron|webhooks?|oauth|logout|callback|worker|run|send|sync|test)\b|cron/i
async function sweep(name, list) {
  const by = {}, bad = [], ms = [], left = [...list]
  await Promise.all(Array.from({ length: 6 }, async () => { while (left.length) { const p = left.pop(), t = Date.now(); let s
    try { const r = await fetch(B + p, { headers: { cookie: `wabek_token=${token}` }, redirect: 'manual', signal: AbortSignal.timeout(30000) }); s = r.status; const b = await r.text(); if (s >= 500) bad.push(`${p} ${s} ${b.slice(0, 140)}`) } catch (e) { s = e.name; bad.push(`${p} ${s}`) }
    ms.push([Date.now() - t, p]); by[s] = (by[s] || 0) + 1 } }))
  ms.sort((a, b) => a[0] - b[0]); console.log(`${name}: ${list.length} ${JSON.stringify(by)} middle ${ms[ms.length >> 1][0]} ms, slowest ${ms.slice(-3).map(x => x[1] + ' ' + x[0]).join(', ')}`); bad.sort().forEach(b => console.log('   ', b))
}
await sweep('pages', all.filter(p => !p.startsWith('/api')))
await sweep('api', all.filter(p => p.startsWith('/api') && !skip.test(p)))
for (const p of ['/api/auth/me', '/api/contacts?limit=5', '/api/inbox/conversations', '/api/campaigns', '/api/admin/users?limit=5', '/api/messages?limit=5']) { const r = await fetch(B + p, { headers: { cookie: `wabek_token=${token}` } }); const t = await r.text(); console.log('sample', p, r.status, t.length, 'bytes') }
X
node /tmp/t.mjs
echo "app log:"; grep -iE "error|refused|PGRST|42[0-9A-Z]{3}" /tmp/app.log | sed -E 's/[0-9a-f-]{36}/<id>/g' | cut -c1-200 | sort | uniq -c | sort -rn | head -25
