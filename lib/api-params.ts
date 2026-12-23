// Filters and links of the public API (/api/v1/...): one that is present but
// not valid is refused. Ignored, it would answer with other customers' records.
import type { NextApiResponse } from 'next'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const text = (v: unknown) => (Array.isArray(v) ? String(v[0] ?? '') : v === undefined || v === null ? '' : String(v)).trim()

/** 400 for a parameter whose value cannot be used. */
export function badParam(res: NextApiResponse, name: string, allowed?: readonly string[]) {
  return res.status(400).json({ error: `Invalid value for "${name}"${allowed ? `. Allowed: ${allowed.join(', ')}` : ''}`, code: 'invalid_parameter', parameter: name })
}

export type ParamRule = 'uuid' | 'date' | 'phone' | readonly string[]

/** The first of `rules` that `input` breaks. Missing and empty values are fine. */
export function wrongParam(input: Record<string, unknown>, rules: Record<string, ParamRule>): string | null {
  for (const [name, rule] of Object.entries(rules)) {
    const v = text(input[name])
    if (!v) continue
    const ok = rule === 'uuid' ? UUID_RE.test(v)
      : rule === 'date' ? /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))
        : rule === 'phone' ? isApiPhone(v)
          : rule.includes(v)
    if (!ok) return name
  }
  return null
}

/** Answers 400 and returns true when a parameter is wrong. */
export function refuseParams(res: NextApiResponse, input: Record<string, unknown>, rules: Record<string, ParamRule>): boolean {
  const name = wrongParam(input, rules)
  if (!name) return false
  const rule = rules[name]
  badParam(res, name, typeof rule === 'string' ? undefined : rule)
  return true
}

/** Phone as it is stored: digits only, without a leading 00. */
export const phoneDigits = (v: unknown): string => text(v).replace(/\D/g, '').replace(/^00/, '')
export const isApiPhone = (v: unknown): boolean => { const n = phoneDigits(v).length; return n >= 7 && n <= 15 }
