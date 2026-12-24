import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'
import {
  ContactFilter, applyContactFilter, chunks, isUuid, parseContactFilter, runLimited, scanContacts,
} from '@/lib/contacts-query'
import { applyAccess, idsInAccess, recordAccess } from '@/lib/governance/scope'
import { audit, governDeleteContacts } from '@/lib/governance/audit'
import { textArray } from '@/lib/pg-filter'

/**
 * POST /api/contacts/bulk
 *   { action: 'delete' | 'block' | 'unblock' | 'add_tag' | 'remove_tag',
 *     ids?: string[]                                   // up to 1000 contacts, or
 *     filter?: { search?, tags?: string[], status? },  // every matching contact (≤ 50,000)
 *     tags?: string[] | tag?: string }                 // add_tag / remove_tag (≤ 20 tags)
 * → 200 { success: true, action, matched, affected }  (+ `deleted` for delete)
 *   matched = contacts targeted, affected = rows actually changed.
 * Only contacts the person may see are targeted (record access, branches).
 * Deleted contacts go to the recycle bin (plans with backups). A very large
 * delete stops before the time limit: `remaining` > 0, send it again.
 *
 * Side effects: none of these actions change opted_out, and the single-contact
 * endpoint emits no webhook for block / unblock / delete / tag edits, so there
 * is nothing to emit here either.
 */
export const config = { maxDuration: 26 }

const MAX_IDS = 1000
const MAX_FILTER = 50_000
const BUDGET_MS = 20_000
const ID_CHUNK = 200 // keeps `id=in.(…)` URLs well under proxy limits
const CONCURRENCY = 6

type Action = 'delete' | 'block' | 'unblock' | 'add_tag' | 'remove_tag'
const ACTIONS: Action[] = ['delete', 'block', 'unblock', 'add_tag', 'remove_tag']

class DbError extends Error {}
const check = <T extends { error: { message: string } | null }>(r: T): T => {
  if (r.error) throw new DbError(r.error.message)
  return r
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'contacts')
  if (!user) return
  const started = Date.now()
  const db = supabaseAdmin()
  const userId = user.userId

  const body = (req.body || {}) as Record<string, unknown>
  const action = body.action as Action
  if (!ACTIONS.includes(action)) return res.status(400).json({ error: 'Invalid action' })

  // Target: explicit ids or a filter (never both).
  let ids: string[] | null = null
  let filter: ContactFilter | null = null
  if (body.filter && typeof body.filter === 'object' && !Array.isArray(body.filter)) {
    filter = parseContactFilter(body.filter as Record<string, unknown>)
  } else {
    const raw = body.ids
    if (!Array.isArray(raw) || !raw.length || raw.some(i => !isUuid(i))) {
      return res.status(400).json({ error: 'ids array required' })
    }
    ids = Array.from(new Set(raw as string[]))
    if (ids.length > MAX_IDS) return res.status(400).json({ error: `Too many ids (max ${MAX_IDS})` })
  }

  let tags: string[] = []
  if (action === 'add_tag' || action === 'remove_tag') {
    const list = Array.isArray(body.tags) ? body.tags : [body.tag]
    if (list.some(t => typeof t !== 'string' || !t.trim() || t.trim().length > 100)) {
      return res.status(400).json({ error: 'tag required' })
    }
    tags = Array.from(new Set((list as string[]).map(t => t.trim())))
    if (!tags.length || tags.length > 20) return res.status(400).json({ error: 'tag required' })
  }

  const now = new Date().toISOString()
  try {
    const access = await recordAccess(user)
    if (ids) ids = await idsInAccess(access, 'contact', ids)
    // How many contacts the filter selects (the UI showed this number).
    let matched = ids ? ids.length : 0
    if (filter) {
      const { count } = check(await applyAccess(applyContactFilter(
        db.from('contacts').select('id', { count: 'exact', head: true }), userId, filter,
      ), access, 'contact'))
      matched = count || 0
      if (matched > MAX_FILTER) {
        return res.status(400).json({ error: `Too many contacts for one bulk action (max ${MAX_FILTER}). Narrow the filter.`, code: 'bulk_too_many', limit: MAX_FILTER })
      }
    }
    if (!matched) return res.status(200).json({ success: true, action, matched: 0, affected: 0, ...(action === 'delete' ? { deleted: 0 } : {}) })

    if (action === 'delete') {
      if (filter) {
        const found: string[] = []
        await scanContacts(db, userId, filter, {
          select: 'id, created_at', max: MAX_FILTER, deadline: started + BUDGET_MS / 2, where: q => applyAccess(q, access, 'contact'), onRows: rows => { found.push(...rows.map(r => r.id)) },
        })
        ids = found
      }
      const deadline = started + BUDGET_MS
      const deleted = await governDeleteContacts(req, user, ids!, deadline)
      const partly = matched > deleted && (Date.now() > deadline || ids!.length < matched)
      return res.status(200).json({ success: true, action, matched, affected: deleted, deleted, ...(partly ? { remaining: matched - deleted } : {}) })
    }

    const done = async (affected: number) => {
      if (affected) await audit(req, user, { action: 'update', entity_type: 'contact', summary: `bulk ${action}: ${affected} contacts`, after: tags.length ? { tags } : null })
      return res.status(200).json({ success: true, action, matched, affected })
    }

    if (action === 'block' || action === 'unblock') {
      const run = async (scope: (q: any) => any): Promise<number> => { // eslint-disable-line @typescript-eslint/no-explicit-any
        const { count } = check(await scope(db.from('contacts').update({ is_blocked: action === 'block', updated_at: now }, { count: 'exact' })
          .eq('is_blocked', action !== 'block'))) // count only rows that actually change
        return count || 0
      }
      let affected = 0
      if (filter) {
        // One statement for the whole filter (count checked above).
        affected = await run(q => applyAccess(applyContactFilter(q, userId, filter!), access, 'contact'))
      } else {
        await runLimited(chunks(ids!, ID_CHUNK), CONCURRENCY, async part => {
          affected += await run(q => q.eq('user_id', userId).in('id', part))
        })
      }
      return done(affected)
    }

    // add_tag / remove_tag: read (id, tags), compute the new array per row,
    // then write rows that end up with the same array together.
    type Row = { id: string; created_at: string; tags: string[] | null }
    const groups = new Map<string, { tags: string[]; ids: string[] }>()
    const plan = (rows: Row[]) => {
      for (const r of rows) {
        const cur = Array.isArray(r.tags) ? r.tags : []
        let next: string[]
        if (action === 'add_tag') {
          const missing = tags.filter(t => !cur.includes(t))
          if (!missing.length) continue
          next = [...cur, ...missing].slice(0, 100)
        } else {
          next = cur.filter(t => !tags.includes(t))
          if (next.length === cur.length) continue
        }
        const key = JSON.stringify(next)
        const g = groups.get(key)
        if (g) g.ids.push(r.id)
        else groups.set(key, { tags: next, ids: [r.id] })
      }
    }

    if (filter) {
      await scanContacts<Row>(db, userId, filter, {
        select: 'id, created_at, tags',
        max: MAX_FILTER,
        // remove_tag only needs rows that carry one of the tags
        where: q => applyAccess(action === 'remove_tag' ? q.overlaps('tags', textArray(tags)) : q, access, 'contact'),
        onRows: plan,
      })
    } else {
      await runLimited(chunks(ids!, ID_CHUNK), CONCURRENCY, async part => {
        const { data } = check(await db.from('contacts').select('id, created_at, tags').eq('user_id', userId).in('id', part))
        plan((data || []) as Row[])
      })
    }

    const writes: Array<{ tags: string[]; ids: string[] }> = []
    for (const g of Array.from(groups.values())) for (const part of chunks(g.ids, ID_CHUNK)) writes.push({ tags: g.tags, ids: part })
    let affected = 0
    await runLimited(writes, CONCURRENCY, async w => {
      const { count } = check(await db.from('contacts')
        .update({ tags: w.tags, updated_at: now }, { count: 'exact' })
        .eq('user_id', userId).in('id', w.ids))
      affected += count || 0
    })
    return done(affected)
  } catch (err) {
    console.error(`[contacts] bulk ${action} error:`, (err as Error).message)
    return res.status(500).json({ error: 'Bulk action failed' })
  }
}
