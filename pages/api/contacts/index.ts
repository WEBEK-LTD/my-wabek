import { NextApiRequest, NextApiResponse } from 'next'
import { z } from 'zod'
import { supabaseAdmin } from '@/lib/supabase'
import { requireMemberAccess } from '@/lib/auth'
import { checkPlanLimit, contactLimitError } from '@/lib/middleware'
import { emitWebhookEvent, newContacts } from '@/lib/outgoing-webhooks'
import { v4 as uuidv4 } from 'uuid'
import Papa from 'papaparse'
import { applyContactFilter, orderContacts, parseContactFilter, scanContacts, totalPastEnd } from '@/lib/contacts-query'
import { VAR_PREFIX, unescapeFormula } from '@/lib/contacts-export'
import { nameFields } from '@/lib/crm/import-fields'
import { recordContactSource } from '@/lib/crm/source'
import { applyAccess, newContactFields, recordAccess, rowInAccess, type RecordAccess } from '@/lib/governance/scope'
import { cleanEmail, contactFieldError } from '@/lib/contact-input'
import { normalizePhone, phoneProblem, plainPhone, storedForms } from '@/lib/integrations/util'

// The import sends its file in parts; older clients send up to 5 MB at once.
export const config = { api: { bodyParser: { sizeLimit: '6mb' } }, maxDuration: 26 }

const createSchema = z.object({
  phone: z.string().min(5).max(64),
  name: z.string().max(200).optional(),
  email: z.preprocess(v => (typeof v === 'string' ? cleanEmail(v) || undefined : v), z.string().email().max(254).optional()),
  tags: z.array(z.string().max(100)).max(50).default([]),
  variables: z.record(z.string().max(1000)).default({}),
})

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireMemberAccess(req, res, 'contacts')
  if (!user) return
  const db = supabaseAdmin()
  // Record access (#99) and branches (#98), as on the CRM customer list.
  const access = await recordAccess(user)

  if (req.method === 'GET') {
    if (req.query.facets === '1') return tagFacets(db, access, res)

    const filter = parseContactFilter(req.query as Record<string, unknown>)
    const pageNum = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1)
    const limitNum = Math.min(Math.max(1, parseInt(String(req.query.limit || '50'), 10) || 50), 200)
    const offset = (pageNum - 1) * limitNum

    // created_at alone is not unique (an import inserts many rows with the same
    // timestamp), so `id` breaks ties and pages never overlap or skip rows.
    const query = orderContacts(applyAccess(applyContactFilter(
      db.from('contacts').select('*', { count: 'exact' }), user.userId, filter,
    ), access, 'contact')).range(offset, offset + limitNum - 1)

    const { data, error, count } = await query
    const past = totalPastEnd(error)
    if (past !== null) return res.status(200).json({ contacts: [], total: past, page: pageNum })
    if (error) {
      console.error('[contacts] list error:', error.message)
      return res.status(500).json({ error: 'Failed to load contacts' })
    }
    return res.status(200).json({ contacts: data, total: count, page: pageNum })
  }

  if (req.method === 'POST') {
    try {
      const body = createSchema.parse(req.body)
      // Phones are stored as digits only with the country code first, as
      // WhatsApp sends them, so "+966 50…" and "0096650…" are the same contact.
      // A number that starts with 0 has no country code and reaches nobody.
      if (phoneProblem(body.phone)) return res.status(400).json(contactFieldError([{ path: ['phone'], message: 'Invalid phone number' }]))
      body.phone = normalizePhone(body.phone)

      // Check duplicate
      const taken = { error: 'Contact with this phone already exists', code: 'contact_exists', field: 'phone' }
      const { data: existing } = await db.from('contacts').select('id').eq('user_id', user.userId).in('phone', storedForms(body.phone)).limit(1)
      if (existing?.length) return res.status(409).json(taken)

      // Plan: max_contacts
      const lim = await checkPlanLimit(user.userId, 'contacts')
      if (!lim.allowed) return res.status(403).json(contactLimitError(lim.limit))

      const { data, error } = await db.from('contacts').insert({
        id: uuidv4(),
        user_id: user.userId,
        ...body,
        ...newContactFields(access),
      }).select().single()

      if (error?.code === '23505') return res.status(409).json(taken)
      if (error) {
        console.error('[contacts] create error:', error.message)
        return res.status(500).json({ error: 'Failed to create contact' })
      }
      await emitWebhookEvent(user.userId, 'contact_created', {
        contact_id: data.id, phone: data.phone, name: data.name || null, email: data.email || null,
        tags: data.tags || [], source: 'dashboard',
      })
      await recordContactSource(db, user.userId, [data.id], 'manual')
      return res.status(201).json({ contact: data })
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json(contactFieldError(err.errors))
      return res.status(500).json({ error: 'Failed to create contact' })
    }
  }

  // Bulk import via CSV: { csv_data, up_to_limit?, field_labels? }. Over the plan's contact limit
  // the import is refused, or with up_to_limit the first new contacts that fit are added.
  // field_labels: { field_1: 'header of the column' } names new custom fields.
  if (req.method === 'PUT') {
    const { csv_data, up_to_limit, field_labels } = req.body || {}
    if (!csv_data || typeof csv_data !== 'string') return res.status(400).json({ error: 'csv_data required' })
    if (csv_data.length > 5 * 1024 * 1024) return res.status(413).json({ error: 'CSV too large' })

    const parsed = Papa.parse(csv_data, { header: true, skipEmptyLines: true, transformHeader: h => h.trim() })
    // Exported files guard formula-like text with a leading apostrophe; drop it.
    const clean = (v: unknown, max: number) => (typeof v === 'string' ? unescapeFormula(v.trim()).slice(0, max) : '')

    // Custom fields: columns named var_<key> (as written by the export and the
    // import wizard) become contact.variables[<key>]. Keys use the same
    // characters as the contact profile editor ([A-Za-z0-9_.-], ≤ 64).
    const varColumns: Array<{ column: string; key: string }> = []
    for (const field of parsed.meta.fields || []) {
      if (!field.toLowerCase().startsWith(VAR_PREFIX)) continue
      const key = field.slice(VAR_PREFIX.length).trim().replace(/[^\w.-]/g, '').slice(0, 64)
      if (!key || ['__proto__', 'constructor', 'prototype'].includes(key)) continue
      if (!varColumns.some(v => v.key === key) && varColumns.length < 50) varColumns.push({ column: field, key })
    }

    // One row per normalized phone (the last occurrence in the file wins), so
    // the upsert never touches the same (user_id, phone) twice.
    type Row = { phone: string; name: string; email: string; tags: string[]; vars: Record<string, string> }
    const byPhone = new Map<string, Row & { at: number }>()
    let invalid = 0, repeated = 0
    for (const [i, row] of Array.from((parsed.data as Array<Record<string, string>>).entries())) {
      if (phoneProblem(row?.phone)) { invalid++; continue }
      const phone = normalizePhone(row.phone)
      if (byPhone.has(phone)) repeated++
      else if (byPhone.size >= 20000) continue
      const vars: Record<string, string> = {}
      for (const { column, key } of varColumns) {
        const v = clean(row[column], 1000)
        if (v) vars[key] = v
      }
      byPhone.delete(phone) // keep insertion order = last occurrence
      byPhone.set(phone, {
        at: i + 1,
        phone,
        name: clean(row.name, 200),
        email: cleanEmail(clean(row.email, 254)),
        tags: typeof row.tags === 'string'
          ? clean(row.tags, 10000).split(';').map(t => t.trim().slice(0, 100)).filter(Boolean).slice(0, 50)
          : [],
        vars,
      })
    }
    const rows = Array.from(byPhone.values())
    const phones = rows.map(r => r.phone)

    // Existing contacts for these phones: an empty CSV cell must not erase a
    // saved name/email, and imported tags are added to the saved ones.
    type Prev = { name: string | null; email: string | null; source: string | null; source_detail: unknown; tags: string[] | null; variables: Record<string, unknown> | null; owner_id: string | null; branch_id: string | null }
    type Saved = Prev & { phone: string }
    const existing = new Map<string, Saved>()
    for (let i = 0; i < phones.length; i += 125) {
      const { data: found, error: findErr } = await db.from('contacts')
        .select('phone, name, email, source, source_detail, tags, variables, owner_id, branch_id')
        .eq('user_id', user.userId).in('phone', phones.slice(i, i + 125).flatMap(storedForms))
      if (findErr) {
        console.error('[contacts] import lookup error:', findErr.message)
        return res.status(500).json({ error: 'Import failed' })
      }
      for (const c of (found || []) as Saved[]) {
        const phone = plainPhone(c.phone)
        if (c.phone === phone || !existing.has(phone)) existing.set(phone, c)
      }
    }
    const fresh = rows.filter(r => !existing.has(r.phone))

    // Plan: max_contacts — only rows that would be NEW count against it
    const lim = await checkPlanLimit(user.userId, 'contacts')
    const room = !lim.allowed ? 0 : lim.limit > 0 ? Math.max(0, lim.limit - lim.current) : fresh.length
    if (fresh.length > room && up_to_limit !== true) {
      return res.status(403).json({
        ...contactLimitError(lim.limit),
        detail: `This import would add ${fresh.length} new contact(s); your plan allows ${lim.limit} and you have ${lim.current}.`,
      })
    }
    const leftOut = new Set(fresh.slice(room).map(r => r.phone))

    // Customers the person may not see stay as they are.
    const hidden = new Set(rows.filter(r => { const prev = existing.get(r.phone); return prev && !rowInAccess(access, 'contact', prev) }).map(r => r.phone))
    const added = newContactFields(access)

    // Every row carries the same columns (no id: the DB default applies to new
    // rows and existing rows keep theirs), with the saved values filled in.
    const payload = rows.filter(r => !leftOut.has(r.phone) && !hidden.has(r.phone)).map(r => {
      const prev = existing.get(r.phone)
      const prevTags = Array.isArray(prev?.tags) ? prev!.tags : []
      // Imported custom fields are merged into the saved ones (empty cells
      // never erase a saved value); at most 100 keys per contact.
      const prevVars = prev?.variables && typeof prev.variables === 'object' && !Array.isArray(prev.variables) ? prev.variables : {}
      const variables: Record<string, unknown> = { ...prevVars }
      for (const [k, v] of Object.entries(r.vars)) {
        if (k in variables || Object.keys(variables).length < 100) variables[k] = v
      }
      return {
        user_id: user.userId,
        phone: prev?.phone || r.phone,
        name: r.name || prev?.name || null,
        email: r.email || prev?.email || null,
        source: prev ? prev.source : 'import', // from the start: an import starts no "tag added" rules
        source_detail: prev ? prev.source_detail : { from: 'csv' },
        tags: Array.from(new Set([...prevTags, ...r.tags])).slice(0, 100),
        variables,
        ...('owner_id' in added ? { owner_id: prev ? prev.owner_id : added.owner_id } : {}),
        ...('branch_id' in added ? { branch_id: prev ? prev.branch_id : added.branch_id } : {}),
      }
    })

    if (payload.length) await nameFields(db, user.userId, field_labels)

    let imported = 0
    for (let i = 0; i < payload.length; i += 1000) {
      const { data, error } = await db.from('contacts')
        .upsert(payload.slice(i, i + 1000), { onConflict: 'user_id,phone', ignoreDuplicates: false })
        .select('id, phone')
      if (error) {
        console.error('[contacts] import error:', error.message)
        return res.status(500).json({ error: 'Import failed', imported })
      }
      imported += data?.length || 0
      // Source of the NEW contacts only (existing ones keep theirs).
      const ids = new Map((data || []).filter(r => !existing.has(plainPhone(r.phone))).map(r => [r.phone, r.id]))
      await recordContactSource(db, user.userId, Array.from(ids.values()), 'import')
      await newContacts(user.userId, payload.slice(i, i + 1000).filter(c => ids.has(c.phone)).map(c => ({ ...c, id: ids.get(c.phone)! })), 'import')
    }
    return res.status(200).json({
      imported,
      total: payload.length,
      inserted: fresh.length - leftOut.size,
      updated: existing.size - hidden.size,
      skipped: hidden.size, // customers of somebody else, left unchanged
      invalid,
      repeated,
      limited: leftOut.size,
      // Rows of csv_data (from 1) that were left out by the two checks above.
      left_out: rows.filter(r => leftOut.has(r.phone) || hidden.has(r.phone)).slice(0, 1000).map(r => ({ row: r.at, reason: hidden.has(r.phone) ? 'hidden' : 'limited' })),
    })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}

/**
 * GET /api/contacts?facets=1 → { tags: [{ tag, count }], scanned, truncated }
 * Distinct tags of the contacts the person may see with the number of contacts
 * carrying each, most used first. Contacts are scanned in pages of 1000 (only rows that
 * have tags), up to 50,000 rows / ~6 s; `truncated` is true when it stopped
 * early (counts then cover the newest contacts only). At most 1000 tags.
 */
async function tagFacets(db: ReturnType<typeof supabaseAdmin>, access: RecordAccess, res: NextApiResponse) {
  const counts = new Map<string, number>()
  try {
    const { read, next } = await scanContacts<{ id: string; created_at: string; tags: string[] | null }>(
      db, access.ownerId, { search: '', tags: [], status: null }, {
        select: 'id, created_at, tags',
        where: q => applyAccess(q.not('tags', 'eq', '{}'), access, 'contact'),
        max: 50_000,
        deadline: Date.now() + 6000,
        onRows: rows => {
          for (const r of rows) for (const tag of r.tags || []) counts.set(tag, (counts.get(tag) || 0) + 1)
        },
      },
    )
    const tags = Array.from(counts, ([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
    res.setHeader('Cache-Control', 'private, max-age=30')
    return res.status(200).json({ tags: tags.slice(0, 1000), distinct: tags.length, scanned: read, truncated: !!next })
  } catch (err) {
    console.error('[contacts] tag facets error:', (err as Error).message)
    return res.status(500).json({ error: 'Failed to load tags' })
  }
}
