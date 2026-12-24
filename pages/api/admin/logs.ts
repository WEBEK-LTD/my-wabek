import { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireAdmin } from '@/lib/auth'
import { escapeFilterValue } from '@/lib/security'
import { logAction, getClientIp } from '@/lib/middleware'
import enumLabels from '@/locales/admin/enums'

const PAGE_SIZE = 50
const EXPORT_CAP = 10000
const EXPORT_CHUNK = 1000 // PostgREST returns at most 1000 rows per request
const RECENT_ACTION_ROWS = 5000

// Actions the admin panel knows a label for (locales/admin/enums.ts `action.*`).
const KNOWN_ACTIONS = Object.keys(enumLabels.en)
  .filter(k => k.startsWith('action.'))
  .map(k => k.slice('action.'.length))

type Filters = { search?: unknown; action_filter?: unknown; user_id?: unknown; date_from?: unknown; date_to?: unknown; mode?: unknown }

// Applies the page's filters to any system_logs query.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function applyFilters<Q extends { eq: any; or: any; gte: any; lte: any }>(query: Q, f: Filters): Q {
  let q = query
  const term = escapeFilterValue(f.search).replace(/\s+/g, '%')
  if (f.mode === 'user' && typeof f.user_id === 'string' && f.user_id) q = q.eq('user_id', f.user_id)
  if (typeof f.action_filter === 'string' && f.action_filter && f.action_filter !== 'all') q = q.eq('action', f.action_filter)
  if (term) q = q.or(`action.ilike.%${term}%,ip_address.ilike.%${term}%,resource.ilike.%${term}%`)
  const df = f.date_from ? new Date(String(f.date_from)) : null
  const dt = f.date_to ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(String(f.date_to)) ? `${f.date_to}T23:59:59.999Z` : String(f.date_to)) : null
  if (df && !isNaN(df.getTime())) q = q.gte('created_at', df.toISOString())
  if (dt && !isNaN(dt.getTime())) q = q.lte('created_at', dt.toISOString())
  return q
}

function csvCell(v: unknown): string {
  if (v === null || v === undefined) return ''
  let s = typeof v === 'string' ? v : JSON.stringify(v)
  // Neutralise spreadsheet formulas (CSV injection).
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

const SELECT = 'id, action, resource, resource_id, details, ip_address, created_at, user_id, users(id, name, email)'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const admin = await requireAdmin(req, res)
  if (!admin) return
  const db = supabaseAdmin()

  const { search, page = '1', user_id, mode = 'system' } = req.query
  const filters: Filters = req.query

  // ── CSV export of the filtered logs (newest first, capped) ──
  if (req.query.export === 'csv') {
    const rows: Record<string, any>[] = []
    for (let from = 0; from < EXPORT_CAP; from += EXPORT_CHUNK) {
      const q = applyFilters(db.from('system_logs').select(SELECT), filters)
        .order('created_at', { ascending: false })
        .range(from, Math.min(from + EXPORT_CHUNK, EXPORT_CAP) - 1)
      const { data, error } = await q
      if (error) {
        console.error('[admin logs] export failed:', error.message)
        return res.status(500).json({ error: 'Failed to export logs' })
      }
      rows.push(...(data || []))
      if (!data || data.length < EXPORT_CHUNK) break
    }
    const header = ['created_at', 'action', 'user_id', 'user_name', 'user_email', 'resource', 'resource_id', 'ip_address', 'details']
    const lines = [header.join(',')]
    for (const r of rows) {
      const u = (Array.isArray(r.users) ? r.users[0] : r.users) as { name?: string; email?: string } | null
      lines.push([r.created_at, r.action, r.user_id, u?.name, u?.email, r.resource, r.resource_id, r.ip_address, r.details].map(csvCell).join(','))
    }
    await logAction({
      userId: admin.userId, action: 'admin_export_logs', resource: 'system_logs',
      details: { rows: rows.length, capped: rows.length >= EXPORT_CAP, filters: { search, action_filter: filters.action_filter, user_id, date_from: filters.date_from, date_to: filters.date_to, mode } },
      ipAddress: getClientIp(req),
    })
    const stamp = new Date().toISOString().slice(0, 10)
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="system-logs-${stamp}.csv"`)
    res.setHeader('X-Export-Rows', String(rows.length))
    // BOM so Excel opens UTF-8 (Arabic names) correctly.
    return res.status(200).send('﻿' + lines.join('\r\n'))
  }

  const pageNum = Math.max(1, parseInt(page as string) || 1)
  const offset = (pageNum - 1) * PAGE_SIZE
  const query = applyFilters(db.from('system_logs').select(SELECT, { count: 'exact' }), filters)
    .order('created_at', { ascending: false })
    .range(offset, offset + PAGE_SIZE - 1)

  const { data, error, count } = await query
  if (error) {
    console.error('[admin logs] query failed:', error.message)
    return res.status(500).json({ error: 'Failed to load logs' })
  }

  // Action filter options: every action the panel knows + the distinct
  // actions of the most recent rows (catches actions without a label).
  const { data: actionRows } = await db.from('system_logs')
    .select('action').order('created_at', { ascending: false }).range(0, RECENT_ACTION_ROWS - 1)
  const actions = Array.from(new Set([...KNOWN_ACTIONS, ...(actionRows || []).map(r => r.action).filter(Boolean)])).sort()

  // For user search mode: find users matching search
  const term = escapeFilterValue(search).replace(/\s+/g, '%')
  let userSuggestions: { id: string; name: string | null; email: string }[] = []
  if (mode === 'user' && term && !user_id) {
    const { data: users } = await db.from('users')
      .select('id, name, email')
      .or(`email.ilike.%${term}%,name.ilike.%${term}%`)
      .limit(10)
    userSuggestions = users || []
  }

  return res.status(200).json({
    logs: data || [],
    total: count || 0,
    page: pageNum,
    actions,
    userSuggestions,
  })
}
