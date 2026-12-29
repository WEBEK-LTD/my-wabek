#!/usr/bin/env bash
# A daily encrypted copy of the database, its files and settings outside this server: restic keeps small
# steps in a folder here, and that folder is mirrored to a private bucket of the old Supabase project.
set -euo pipefail; umask 077
ETC=/etc/wabek-db; D=/var/lib/wabek-db
sq() { grep -E "^$1=" /etc/wabek-baileys.env | head -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }
[ -s $ETC/offsite.password ] || openssl rand -hex 24 > $ETC/offsite.password
[ -s $ETC/offsite.env ] || printf 'OFF_URL=%s\nOFF_KEY=%s\nOFF_BUCKET=wabek-backups\n' "$(sq SUPABASE_URL)" "$(sq SUPABASE_SERVICE_KEY)" > $ETC/offsite.env
install -d -m 755 /opt/wabek-db
cat > /opt/wabek-db/mirror.js <<'X'
// push: the restic folder → the private bucket (new files first, then what restic dropped). pull <dir>: back again.
const fs = require('fs'), path = require('path'), { OFF_URL, OFF_KEY, OFF_BUCKET: B } = process.env, DIR = process.env.REPO
const H = { apikey: OFF_KEY, authorization: `Bearer ${OFF_KEY}` }, MAX = 900 * 1048576
const call = async (m, p, body, x = {}) => { for (let i = 1; ; i++) { try {
  const r = await fetch(`${OFF_URL}/storage/v1/${p}`, { method: m, headers: { ...H, ...x }, body, signal: AbortSignal.timeout(120000) })
  if (r.ok) return r; const t = await r.text(); if (i > 4 || (r.status < 500 && r.status !== 429)) throw Object.assign(new Error(`${m} ${p.slice(0, 60)} ${r.status} ${t.slice(0, 150)}`), { fatal: true }) }
  catch (e) { if (e.fatal || i > 4) throw e } await new Promise(r => setTimeout(r, 2000 * i)) } }
const json = (m, p, b) => call(m, p, JSON.stringify(b), { 'content-type': 'application/json' }).then(r => r.json())
const lanes = async (list, n, f) => { const q = [...list]; await Promise.all(Array.from({ length: n }, async () => { while (q.length) await f(q.shift()) })) }
async function remote() { const out = new Map(), dirs = ['']
  while (dirs.length) { const now = dirs.splice(0); await lanes(now, 8, async d => { for (let o = 0; ; o += 1000) { const l = await json('POST', `object/list/${B}`, { prefix: d, limit: 1000, offset: o, sortBy: { column: 'name', order: 'asc' } })
    for (const f of l) f.id ? out.set(d + f.name, +f.metadata.size) : dirs.push(d + f.name + '/'); if (l.length < 1000) break } }) } return out }
const local = (d = DIR, p = '', o = new Map()) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) if (!(p === '' && e.name === 'locks')) e.isDirectory() ? local(path.join(d, e.name), p + e.name + '/', o) : o.set(p + e.name, fs.statSync(path.join(d, e.name)).size); return o }
;(async () => {
  if (process.argv[2] === 'pull') { const r = await remote(), to = process.argv[3]; await lanes(r.keys(), 6, async n => { const b = Buffer.from(await (await call('GET', `object/authenticated/${B}/${n}`)).arrayBuffer()), f = path.join(to, n); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b) }); return console.log(`pulled ${r.size} files`) }
  const have = (await json('GET', 'bucket').catch(() => call('GET', 'bucket').then(r => r.json()))).find(b => b.id === B)
  if (!have) await json('POST', 'bucket', { id: B, name: B, public: false }); else if (have.public) throw new Error('the bucket is public: nothing sent')
  const l = local(), r = await remote(), total = [...l.values()].reduce((a, b) => a + b, 0); if (total > MAX) throw new Error(`${(total / 1048576) | 0} MB is over the room there`)
  const order = n => n.startsWith('data/') ? 0 : n.startsWith('index/') ? 1 : n.startsWith('snapshots/') ? 3 : 2, need = [...l.keys()].filter(n => r.get(n) !== l.get(n)); let sent = 0
  for (const k of [0, 1, 2, 3]) await lanes(need.filter(n => order(n) === k), 4, async n => { const b = fs.readFileSync(path.join(DIR, n)); await call('POST', `object/${B}/${n}`, b, { 'content-type': 'application/octet-stream', 'x-upsert': 'true' }); sent += b.length })
  const gone = [...r.keys()].filter(n => !l.has(n)); for (let i = 0; i < gone.length; i += 100) await json('DELETE', `object/${B}`, { prefixes: gone.slice(i, i + 100) })
  const now = await remote(), bad = [...l].filter(([n, s]) => now.get(n) !== s).length; if (bad) throw new Error(`${bad} files differ after sending`)
  console.log(`off-site: ${need.length} files sent (${(sent / 1048576).toFixed(1)} MB), ${gone.length} old removed, ${l.size} there, ${(total / 1048576).toFixed(0)} MB`)
})().catch(e => { console.error('off-site copy failed:', e.message); process.exit(1) })
X
chmod 644 /opt/wabek-db/mirror.js
cat > /usr/local/sbin/wabek-db-offsite <<'X'
#!/usr/bin/env bash
# Daily copy outside this server. Getting it back: docs/database-server.md in the WABEK repository.
set -euo pipefail; umask 077; exec 9>/run/wabek-db-offsite.lock; flock -n 9 || { echo "already running"; exit 1; }
export PODMAN_IGNORE_CGROUPSV1_WARNING=1 REPO=/var/lib/wabek-db/offsite RESTIC_CACHE_DIR=/var/cache/wabek-restic; D=/var/lib/wabek-db
set -a; . /etc/wabek-db/offsite.env; set +a; . /etc/wabek-db/keys.env
R=$(command -v restic); r() { "$R" -q -r $REPO --password-file /etc/wabek-db/offsite.password "$@"; }
[ -f $REPO/config ] || r init
r backup --host wabek --tag db --stdin-filename wabek.dump --stdin-from-command -- podman exec -e PGPASSWORD=$PG_PASSWORD wabek-db-pg pg_dump -h 127.0.0.1 -p 54322 -U supabase_admin -d postgres -Fc -Z 0 -n public -n backup_before_576 -n auth -n storage
r backup --host wabek --tag files $D/storage /etc/wabek-db /etc/containers/systemd/ --exclude /etc/wabek-db/offsite.password
r forget --group-by host,tags --keep-daily 14 --keep-weekly 8 --prune; r check
/opt/wabek-node/bin/node /opt/wabek-db/mirror.js push
X
chmod 700 /usr/local/sbin/wabek-db-offsite
printf '[Unit]\nDescription=WABEK database: copy outside this server\nAfter=wabek-db-pg.service network-online.target\n[Service]\nType=oneshot\nExecStart=/usr/local/sbin/wabek-db-offsite\nNice=10\nTimeoutStartSec=3600\n' > /etc/systemd/system/wabek-db-offsite.service
printf '[Unit]\nDescription=WABEK database: daily copy outside this server\n[Timer]\nOnCalendar=*-*-* 02:17:00 UTC\nRandomizedDelaySec=10m\nPersistent=true\n[Install]\nWantedBy=timers.target\n' > /etc/systemd/system/wabek-db-offsite.timer
systemctl daemon-reload; T=$SECONDS; systemctl start wabek-db-offsite || true; journalctl -u wabek-db-offsite --since -10min --no-pager -o cat | tail -8 | cut -c1-300; echo "took $((SECONDS-T))s"; systemctl show -p Result --value wabek-db-offsite
systemctl enable -q --now wabek-db-offsite.timer; systemctl list-timers wabek-db-offsite.timer --no-pager | sed -n 2p
