// Every unit test of the repository: npm run test:all
// A folder with its own npm script (test:<folder>) runs with that script, all others
// with scripts/run-ts-tests.mjs. Prints one line per folder and the output of failures.
import { spawn } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..')
const scripts = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).scripts
const run = 'scripts/run-ts-tests.mjs'
/** Files that need the "next" stand-in of their npm script. */
const OWN_SCRIPT = /bot-routing|email-attachments|phone-display/
const jobs = [['commerce', [['npm', 'run', '-s', 'test:commerce']]]]
for (const d of readdirSync(path.join(root, 'tests'), { withFileTypes: true }).filter(x => x.isDirectory())) {
  const own = readdirSync(path.join(root, 'tests', d.name)).filter(f => f.endsWith('.test.ts'))
  if (!own.length) continue
  if (d.name === 'channels') jobs.push([d.name, [...own.filter(f => !OWN_SCRIPT.test(f)).map(f => ['node', run, `tests/channels/${f}`]), ['npm', 'run', '-s', 'test:channels-ai']]])
  else jobs.push([d.name, [scripts[`test:${d.name}`] ? ['npm', 'run', '-s', `test:${d.name}`] : ['node', run, `tests/${d.name}`]]])
}
const exec = ([cmd, ...args]) => new Promise(done => {
  const out = [], child = spawn(cmd, args, { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.on('data', d => out.push(d)); child.stderr.on('data', d => out.push(d))
  child.on('close', code => done({ code, out: Buffer.concat(out).toString() }))
})
const count = (out, word) => [...out.matchAll(new RegExp(`^(?:# |ℹ )${word} (\\d+)`, 'gm'))].reduce((n, m) => n + Number(m[1]), 0)
let failed = 0
const lane = async () => {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    const results = []
    for (const c of job[1]) results.push(await exec(c))
    const out = results.map(r => r.out).join('\n'), bad = results.some(r => r.code) || count(out, 'fail') > 0
    if (bad) failed++
    console.log(`${bad ? 'FAILED' : 'ok    '} ${job[0]}: ${count(out, 'pass')} passed, ${count(out, 'fail')} failed`)
    if (bad) console.log(out.split('\n').filter((l, i, all) => all.slice(Math.max(0, i - 25), i + 1).some(x => /^\s*not ok|^✖|Error \[|SyntaxError|Cannot find/.test(x))).slice(0, 80).join('\n'))
  }
}
await Promise.all(Array.from({ length: Math.max(1, Math.min(3, availableParallelism() - 1)) }, lane))
console.log(failed ? `\n${failed} folders with failures` : '\nAll tests passed')
process.exit(failed ? 1 : 0)
