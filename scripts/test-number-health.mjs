// Runs the pure-function tests of lib/number-health with node:test.
//   node scripts/test-number-health.mjs
// The repo has no test runner: the TypeScript sources are transpiled to
// CommonJS in a temp folder (typescript is a dev dependency) and run there.
import ts from 'typescript'
import { readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(tmpdir(), `wabek-nh-tests-${process.pid}`)
const dirs = ['lib/number-health', 'tests/number-health']
const extra = ['lib/tz-dates.ts']
const files = [...dirs.flatMap(d => readdirSync(join(root, d)).filter(f => f.endsWith('.ts')).map(f => `${d}/${f}`)), ...extra]
for (const rel of files) {
  const src = readFileSync(join(root, rel), 'utf8')
  // Only pure modules are tested; server modules (importing @/…) are skipped.
  if (rel.startsWith('lib/number-health/') && /from '@\//.test(src)) continue
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText
  const dest = join(out, rel.replace(/\.ts$/, '.js'))
  mkdirSync(dirname(dest), { recursive: true })
  writeFileSync(dest, js)
}
const tests = readdirSync(join(out, 'tests/number-health')).filter(f => f.endsWith('.test.js')).map(f => join(out, 'tests/number-health', f))
const r = spawnSync(process.execPath, ['--test', ...tests], { stdio: 'inherit' })
rmSync(out, { recursive: true, force: true })
process.exit(r.status ?? 1)
