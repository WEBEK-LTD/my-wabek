// Is the live database what the migrations of this checkout make? Run before a release.
//   DATABASE_URL_A=postgres://… (live, read only is enough)
//   DATABASE_URL_B=postgres://… (an empty database with all migrations applied)
//   node scripts/schema-compare.mjs
// Needs psql. Reads catalogs only, never table rows. Exit 1 when something the app
// could notice is different: tables, columns, constraints, indexes, functions,
// triggers, policies.
import { execFileSync } from 'node:child_process'

const PUB = `'public'::regnamespace`
const QUERIES = {
  column: `SELECT c.relname||'.'||a.attname, format_type(a.atttypid,a.atttypmod)||CASE WHEN a.attnotnull THEN ' not null' ELSE '' END||COALESCE(' default '||pg_get_expr(d.adbin,d.adrelid),'')
    FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
    WHERE c.relnamespace=${PUB} AND c.relkind IN ('r','p') AND a.attnum>0 AND NOT a.attisdropped`,
  'row security': `SELECT relname, relrowsecurity::text FROM pg_class WHERE relnamespace=${PUB} AND relkind IN ('r','p')`,
  constraint: `SELECT c.relname||'.'||k.conname, pg_get_constraintdef(k.oid) FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid WHERE k.connamespace=${PUB} AND k.contype<>'n'`,
  index: `SELECT i.relname, pg_get_indexdef(x.indexrelid)||CASE WHEN x.indisvalid THEN '' ELSE ' INVALID' END FROM pg_index x JOIN pg_class i ON i.oid=x.indexrelid WHERE i.relnamespace=${PUB}`,
  function: `SELECT p.proname||'('||pg_get_function_identity_arguments(p.oid)||')', md5(p.prosrc)||' '||pg_get_function_result(p.oid)||' '||p.prosecdef||' '||COALESCE(p.proconfig::text,'') FROM pg_proc p
    WHERE p.pronamespace=${PUB} AND NOT EXISTS (SELECT 1 FROM pg_depend x WHERE x.classid='pg_proc'::regclass AND x.objid=p.oid AND x.deptype='e')`,
  trigger: `SELECT c.relname||'.'||t.tgname, pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE c.relnamespace=${PUB} AND NOT t.tgisinternal`,
  policy: `SELECT tablename||': '||policyname, cmd||' '||roles::text||' '||COALESCE(qual,'')||' '||COALESCE(with_check,'') FROM pg_policies WHERE schemaname='public'`,
}
const [A, B] = [process.env.DATABASE_URL_A, process.env.DATABASE_URL_B]
if (!A || !B) { console.error('Set DATABASE_URL_A (live) and DATABASE_URL_B (all migrations).'); process.exit(2) }

// The address goes in through the environment, so that a password never shows in the process list.
const login = address => {
  const u = new URL(address), part = decodeURIComponent
  return { PGHOST: u.hostname, PGPORT: u.port || '5432', PGUSER: part(u.username), PGPASSWORD: part(u.password), PGDATABASE: part(u.pathname.slice(1)) || 'postgres', PGSSLMODE: u.searchParams.get('sslmode') || 'prefer' }
}
const read = (url, q) => {
  const out = execFileSync('psql', ['-X', '-At', '-v', 'ON_ERROR_STOP=1', '-c', `SET default_transaction_read_only = on`, '-c', `SELECT json_agg(json_build_array(k, v)) FROM (${q}) AS t(k, v)`],
    { env: { ...process.env, ...login(url), PGOPTIONS: '-c search_path=public,extensions' }, maxBuffer: 1 << 28 }).toString()
  return new Map((JSON.parse(out.split('\n').filter(l => l && l !== 'SET').join('\n') || '[]') || []).map(([k, v]) => [k, String(v).replace(/\s+/g, ' ')]))
}

let total = 0
for (const [kind, q] of Object.entries(QUERIES)) {
  const a = read(A, q), b = read(B, q)
  const lines = []
  for (const k of [...new Set([...a.keys(), ...b.keys()])].sort()) {
    if (!b.has(k)) lines.push(`  only live:       ${k}`)
    else if (!a.has(k)) lines.push(`  only migrations: ${k}`)
    else if (a.get(k) !== b.get(k)) lines.push(`  different:       ${k}\n      live:       ${a.get(k).slice(0, 300)}\n      migrations: ${b.get(k).slice(0, 300)}`)
  }
  total += lines.length
  console.log(`${kind}: ${lines.length ? `${lines.length} differences` : `same (${a.size})`}`)
  if (lines.length) console.log(lines.join('\n'))
}
console.log(total ? `\n${total} differences` : '\nNo differences')
process.exit(total ? 1 : 0)
