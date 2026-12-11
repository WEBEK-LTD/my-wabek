// Builds the extension into dist/ and zips it to
// public/downloads/wabek-chrome-extension.zip (for "Load unpacked" installs
// and for a later Chrome Web Store upload — this script never publishes).
//   cd integrations/chrome-extension && npm ci && npm run typecheck && npm run build
import { build } from 'esbuild'
import { cpSync, mkdirSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const dist = join(here, 'dist')
const out = resolve(here, '../../public/downloads/wabek-chrome-extension.zip')

rmSync(dist, { recursive: true, force: true })
mkdirSync(dist, { recursive: true })
await build({
  entryPoints: { background: 'src/background.ts', content: 'src/content.ts', sidepanel: 'src/sidepanel.ts' },
  outdir: dist, bundle: true, format: 'iife', target: 'chrome116', minify: true, legalComments: 'none', absWorkingDir: here, logLevel: 'info',
})
cpSync(join(here, 'static'), dist, { recursive: true })
const manifest = JSON.parse(readFileSync(join(dist, 'manifest.json'), 'utf8'))
for (const f of ['background.js', 'content.js', 'sidepanel.js', 'sidepanel.html', 'sidepanel.css', 'icons/icon-128.png', '_locales/en/messages.json']) {
  if (!existsSync(join(dist, f))) throw new Error(`missing ${f}`)
}
rmSync(out, { force: true })
mkdirSync(dirname(out), { recursive: true })
// -X: no extra file attributes, -D: no directory entries → reproducible archive.
execFileSync('zip', ['-r', '-X', '-D', '-q', out, '.'], { cwd: dist })
console.log(`Built ${manifest.name} ${manifest.version} → ${out}`)
