// Audit trail (#100) — pure helpers: before/after diff, secret redaction,
// CSV export. No server imports.

export const AUDIT_ENTITY_TYPES = [
  'deal', 'pipeline', 'contact', 'task', 'ticket', 'order', 'appointment',
  'settings', 'team', 'permissions', 'api_key', 'export', 'privacy', 'consent',
  'security', 'session', 'backup', 'retention', 'recycle_bin', 'workspace', 'impersonation', 'portal', 'marketplace_app',
] as const
export type AuditEntityType = (typeof AUDIT_ENTITY_TYPES)[number]

export const AUDIT_ACTIONS = [
  'create', 'update', 'delete', 'restore', 'export', 'erase', 'anonymise', 'grant', 'withdraw',
  'enable', 'disable', 'revoke', 'login', 'switch', 'invite', 'accept', 'run', 'download',
  'start', 'extend', 'stop', 'request',
] as const

// Never stored in before/after: secrets, hashes, tokens.
const SECRET_KEY_RE = /(password|secret|token|api_key|apikey|key_hash|hash|otp|private|credential|signature)/i
const MAX_VALUE_CHARS = 2000
const MAX_KEYS = 80

function clip(v: unknown, depth = 0): unknown {
  if (v === null || v === undefined) return v ?? null
  if (typeof v === 'string') return v.length > MAX_VALUE_CHARS ? v.slice(0, MAX_VALUE_CHARS) + '…' : v
  if (typeof v === 'number' || typeof v === 'boolean') return v
  if (Array.isArray(v)) return depth > 2 ? `[${v.length} items]` : v.slice(0, 50).map(x => clip(x, depth + 1))
  if (typeof v === 'object') {
    if (depth > 2) return '{…}'
    return redact(v as Record<string, unknown>, depth + 1)
  }
  return String(v)
}

/** Copy of an object without secret-looking keys, with long values clipped. */
export function redact(obj: Record<string, unknown> | null | undefined, depth = 0): Record<string, unknown> | null {
  if (!obj || typeof obj !== 'object') return null
  const out: Record<string, unknown> = {}
  let n = 0
  for (const [k, v] of Object.entries(obj)) {
    if (n++ >= MAX_KEYS) break
    out[k] = SECRET_KEY_RE.test(k) ? '[redacted]' : clip(v, depth)
  }
  return out
}

const IGNORED = new Set(['updated_at', 'position', 'last_activity_at', 'lead_score_updated_at'])

/**
 * Only the fields that changed, as { before, after } (redacted). Both null
 * when nothing relevant changed. A create has before = null; a delete after = null.
 */
export function auditDiff(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
): { before: Record<string, unknown> | null; after: Record<string, unknown> | null; changed: string[] } {
  if (!before && !after) return { before: null, after: null, changed: [] }
  if (!before) return { before: null, after: redact(after), changed: Object.keys(after || {}) }
  if (!after) return { before: redact(before), after: null, changed: Object.keys(before) }
  const b: Record<string, unknown> = {}
  const a: Record<string, unknown> = {}
  const changed: string[] = []
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  for (const k of keys) {
    if (IGNORED.has(k)) continue
    if (!(k in after)) continue // partial "after" (a patch): untouched keys are not changes
    if (!(k in before)) continue // fields the API adds to its answer (joined objects), not stored columns
    if (JSON.stringify(before[k] ?? null) === JSON.stringify(after[k] ?? null)) continue
    changed.push(k)
    b[k] = before[k] ?? null
    a[k] = after[k] ?? null
  }
  if (!changed.length) return { before: null, after: null, changed }
  return { before: redact(b), after: redact(a), changed }
}

function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)
  // Spreadsheet formula injection.
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** CSV text (UTF-8 BOM for Excel) of rows in the given column order; `header: false` = only the lines, to add to a file. */
export function toCsv(rows: Record<string, unknown>[], columns: readonly string[], opts: { header?: boolean } = {}): string {
  const header = opts.header !== false
  const lines = header ? [columns.join(',')] : []
  for (const r of rows) lines.push(columns.map(c => csvCell(r[c])).join(','))
  return (header ? '﻿' : '') + lines.join('\r\n') + '\r\n'
}

export const AUDIT_CSV_COLUMNS = ['created_at', 'actor_label', 'actor_id', 'via', 'action', 'entity_type', 'entity_id', 'summary', 'before', 'after', 'ip_address'] as const
export const CONSENT_CSV_COLUMNS = ['created_at', 'phone', 'contact_id', 'status', 'channel', 'purpose', 'source', 'text_shown', 'law', 'ip_address', 'recorded_by'] as const
