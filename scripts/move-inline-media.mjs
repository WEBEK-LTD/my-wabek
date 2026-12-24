// Moves old photos and files out of the messages table into the storage.
// Until October 2026 WhatsApp Web files were saved as text (data: URLs) inside
// messages.media_url. Today's incoming files go to the storage; this script does
// the same for the old ones, with the same helper and the same access.
//
//   node scripts/move-inline-media.mjs                 counts and checks only, changes nothing
//   node scripts/move-inline-media.mjs --go            moves them (take a backup first)
//   node scripts/move-inline-media.mjs --go --limit 20 only so many
//   node scripts/move-inline-media.mjs --undo FILE     puts the files of a list back into the rows
//
// Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Can be stopped and
// started again: a moved row no longer matches. Every moved row is written to a list
// (inline-media-<time>.jsonl) before the row is changed. The table gives the space
// back only after VACUUM (FULL) messages, in a quiet hour.
import { appendFileSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(import.meta.url), Module = require('module'), ts = require('typescript')
const root = path.resolve(import.meta.dirname, '..')
const resolve = Module._resolveFilename
Module._resolveFilename = function (r, ...a) { return resolve.call(this, r.startsWith('@/') ? path.join(root, r.slice(2)) : r, ...a) }
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(readFileSync(f, 'utf8'), { fileName: f, compilerOptions: { module: 1, target: 7, esModuleInterop: true } }).outputText, f)

const args = process.argv.slice(2), value = k => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined)
const go = args.includes('--go'), undo = value('--undo'), limit = Number(value('--limit')) || Infinity
if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) { console.error('Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.'); process.exit(2) }
const { supabaseAdmin } = require(path.join(root, 'lib/supabase.ts'))
const { parseDataUrl, uploadMediaBuffer, contentMatchesMime, baseMime, isAllowedMime } = require(path.join(root, 'lib/media-storage.ts'))
const db = supabaseAdmin()
const must = ({ data, error }) => { if (error) throw new Error(error.message); return data }
const stored = async url => { const r = await fetch(url); if (!r.ok) throw new Error(`the stored file answers ${r.status}`); return Buffer.from(await r.arrayBuffer()) }

if (undo) {
  let n = 0
  for (const line of readFileSync(undo, 'utf8').split('\n').filter(Boolean)) {
    const { id, url, mime } = JSON.parse(line)
    const back = `data:${mime};base64,${(await stored(url)).toString('base64')}`
    n += must(await db.from('messages').update({ media_url: back }).eq('id', id).eq('media_url', url).select('id')).length
  }
  console.log(`${n} rows put back`)
  process.exit(0)
}

const list = `inline-media-${new Date().toISOString().replace(/[:.]/g, '-')}.jsonl`
let seen = 0, moved = 0, bytes = 0, problems = 0
for (let after = '00000000-0000-0000-0000-000000000000'; seen < limit;) {
  // Ids first, the files one by one: 25 files at once could be 100 MB in one answer.
  const ids = must(await db.from('messages').select('id').like('media_url', 'data:%').gt('id', after).order('id').limit(25))
  if (!ids.length) break
  for (const { id } of ids) {
    after = id
    if (++seen > limit) break
    try {
      const row = must(await db.from('messages').select('user_id, media_url').eq('id', id).maybeSingle())
      const file = parseDataUrl(row?.media_url)
      if (!file || !file.buffer.length) throw new Error('not a readable file')
      const type = baseMime(file.mimeType)
      if (isAllowedMime(type) && !contentMatchesMime(file.buffer, type)) console.log(`note ${id}: the content does not look like ${type}; it is moved as it is`)
      bytes += file.buffer.length
      if (!go) continue
      const up = await uploadMediaBuffer(file.buffer, { userId: row.user_id, mimeType: file.mimeType })
      if (!up) throw new Error('upload failed')
      if (!(await stored(up.url)).equals(file.buffer)) throw new Error('the stored file is not the same')
      appendFileSync(list, JSON.stringify({ id, url: up.url, mime: file.mimeType, bytes: file.buffer.length }) + '\n')
      // Only while the row still holds the file.
      if (must(await db.from('messages').update({ media_url: up.url }).eq('id', id).like('media_url', 'data:%').select('id')).length) moved++
    } catch (e) { problems++; console.error(`left as it is: ${id}: ${e.message}`) }
  }
}
console.log(`${Math.min(seen, limit)} files, ${(bytes / 1048576).toFixed(1)} MB, ${moved} moved, ${problems} problems${go ? (moved ? `, list: ${list}` : '') : ' (nothing changed; add --go to move them)'}`)
process.exit(problems ? 1 : 0)
