// The list of what is stored about a person (lib/governance/person-data.ts)
// against the migrations: a new table with a customer in it must be added
// there, or "Erase" would leave it behind.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { DATA_AREAS, LINK_ONLY_TABLES, PERSON_TABLES } from '../../lib/governance/person-data'

const DIR = path.join(process.cwd(), 'supabase/migrations')
const NAME = String.raw`(?:public\.)?"?([a-z_0-9]+)"?`

/** Tables whose rows name a contact, read from every migration in order. */
function tablesWithContact(): Set<string> {
  const found = new Set<string>()
  for (const f of fs.readdirSync(DIR).filter(n => n.endsWith('.sql')).sort()) {
    const sql = fs.readFileSync(path.join(DIR, f), 'utf8').replace(/--.*$/gm, '').toLowerCase()
    for (const m of sql.matchAll(new RegExp(String.raw`create table\s+(?:if not exists\s+)?${NAME}\s*\(([\s\S]*?)\n\s*\)\s*;`, 'g')))
      if (/\bcontact_id\s+uuid\b/.test(m[2])) found.add(m[1])
    for (const m of sql.matchAll(new RegExp(String.raw`alter table\s+(?:if exists\s+)?(?:only\s+)?${NAME}([^;]*);`, 'g')))
      if (/add column\s+(?:if not exists\s+)?contact_id\s+uuid\b/.test(m[2])) found.add(m[1])
    for (const m of sql.matchAll(new RegExp(String.raw`drop table\s+(?:if exists\s+)?${NAME}`, 'g'))) found.delete(m[1])
  }
  return found
}

test('every table with a contact in it is on the list', () => {
  const known = new Set<string>([...PERSON_TABLES.map(t => t.table), ...LINK_ONLY_TABLES])
  const inDb = tablesWithContact()
  assert.ok(inDb.size > 40, `only ${inDb.size} tables read`)
  assert.deepEqual([...inDb].filter(t => !known.has(t)).sort(), [])
})

test('the list names each table once and only known groups', () => {
  const names = PERSON_TABLES.map(t => t.table)
  assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), [])
  assert.deepEqual(PERSON_TABLES.filter(t => !(DATA_AREAS as readonly string[]).includes(t.area)).map(t => t.table), [])
  for (const t of PERSON_TABLES) for (const parent of Object.values(t.via || {})) assert.ok(names.includes(parent), `${t.table} -> ${parent}`)
})

test('rows reached through a table whose rows are deleted are handled first', () => {
  const at = new Map(PERSON_TABLES.map((t, i) => [t.table, i]))
  for (const t of PERSON_TABLES) for (const parent of Object.values(t.via || {})) {
    const p = PERSON_TABLES[at.get(parent)!]
    if (p.erase === 'delete' || p.anonymise === 'delete') assert.ok(at.get(t.table)! < at.get(parent)!, `${t.table} must come before ${parent}`)
  }
})
