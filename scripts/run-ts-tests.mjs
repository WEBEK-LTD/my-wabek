// Minimal TypeScript test runner (no test framework in the repo):
//   node scripts/run-ts-tests.mjs tests/crm-support
// Compiles .ts on the fly with the project's TypeScript and runs node:test.
import { createRequire } from 'module'
import { readdirSync, statSync, readFileSync } from 'fs'
import { spawn } from 'child_process'
import { availableParallelism } from 'os'
import path from 'path'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const Module = require('module')
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..')

// "@/x" → <root>/x
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, parent, ...rest) {
  if (request.startsWith('@/')) request = path.join(root, request.slice(2))
  return origResolve.call(this, request, parent, ...rest)
}
require.extensions['.ts'] = function (module, filename) {
  const out = ts.transpileModule(readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    fileName: filename,
  })
  module._compile(out.outputText, filename)
}

const target = path.resolve(process.argv[2] || 'tests')
const files = statSync(target).isDirectory()
  ? readdirSync(target).filter(f => f.endsWith('.test.ts')).map(f => path.join(target, f))
  : [target]
if (files.length === 1) require(files[0])
else {
  // A process of its own per file: tests set environment variables and start their own stand-in database.
  const self = path.resolve(process.argv[1])
  const next = async () => {
    for (let f = files.shift(); f; f = files.shift()) {
      const out = []
      const child = spawn(process.execPath, [...process.execArgv, self, f])
      child.stdout.on('data', d => out.push(d))
      child.stderr.on('data', d => out.push(d))
      const code = await new Promise(done => child.on('close', done))
      process.stdout.write(Buffer.concat(out))
      if (code) process.exitCode = 1
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, next))
}
