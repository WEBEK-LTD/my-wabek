import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/** Every action and resource written to the system log has a name in the admin's language. */
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : [])
const code = [...files('lib'), ...files('pages/api')].flatMap(f => readFileSync(f, 'utf8').match(/logAction\(\{[^}]*/g) || []).join('\n')
const labels = readFileSync('locales/admin/enums.ts', 'utf8')

for (const kind of ['action', 'resource'] as const) test(`every logged ${kind} has a label in four languages`, () => {
  const names = Array.from(new Set(Array.from(code.matchAll(new RegExp(`${kind}: '([\\w.]+)'`, 'g')), m => m[1])))
  assert.ok(names.length > 10)
  const missing = names.filter(n => labels.split(`'${kind}.${n}':`).length !== 5)
  assert.deepEqual(missing, [])
})
