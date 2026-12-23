// Lists that go on where the last page stopped: rows made in one go share one time.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { startFakeDb } from '../governance/fake-postgrest'

let db: Awaited<ReturnType<typeof startFakeDb>>
let cursorLib: typeof import('../../lib/page-cursor')
let supabaseAdmin: typeof import('../../lib/supabase').supabaseAdmin
before(async () => {
  const at = (i: number) => (i < 25 ? '2026-12-20T10:00:00.123456+00:00' : `2026-12-19T10:00:${i}.000000+00:00`)
  db = await startFakeDb({ things: Array.from({ length: 30 }, (_, i) => ({ id: `00000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`, created_at: at(i) })) }, { or: true })
  process.env.NEXT_PUBLIC_SUPABASE_URL = db.url
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
  process.env.JWT_SECRET = 'x'.repeat(40)
  cursorLib = await import('../../lib/page-cursor')
  supabaseAdmin = (await import('../../lib/supabase')).supabaseAdmin
})
after(() => db.close())

test('every row once, also when a page ends between rows of the same time', async () => {
  const seen: string[] = []
  let cursor: string | null = null, pages = 0
  do {
    const { data, error } = await cursorLib.newestAfter(supabaseAdmin().from('things').select('*'), 'created_at', cursor).limit(10) as { data: Record<string, unknown>[]; error: unknown }
    assert.equal(error, null)
    seen.push(...data.map(r => String(r.id)))
    cursor = cursorLib.nextAfter(data, 'created_at', 10)
    pages++
  } while (cursor && pages < 9)
  assert.equal(seen.length, 30)
  assert.equal(new Set(seen).size, 30)
})
