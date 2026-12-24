// CRM journeys — "WhatsApp template" steps on a number linked by QR code (server only).
//
// Meta delivers templates only from official (Cloud API) numbers. When the account
// has one of those too, a QR number sends the approved template's text with the
// step's values filled in; otherwise the step fails and the builder says so before.
import { getMessageTemplates } from '@/lib/whatsapp'
import { cleanTemplateParam } from '@/lib/campaign-templates'
import { resolveProvider, templateLanguageOrder } from '@/lib/wa-smart-send'
import { check, type DB } from './server'

/** Why a template cannot go out as text (locales/dashboard/journeys/sandbox `reason_<code>`). */
export type TemplateProblem = 'template_needs_official' | 'template_not_found' | 'template_unreadable' | 'template_media' | 'template_values'

export interface MetaTemplate {
  name?: string; language?: string; status?: string
  components?: Array<{ type?: string; format?: string; text?: string; buttons?: Array<{ type?: string; text?: string; url?: string; phone_number?: string }> }>
}

const VARIABLE = /\{\{\s*([a-z0-9_]+)\s*\}\}/gi

/**
 * What the customer reads: header, body with the values, footer, and the buttons that lead somewhere.
 * Values belong to {{1}}, {{2}} … or, when the variables have names, to the names in the order they appear.
 */
export function templateText(t: MetaTemplate, params: string[]): { text: string } | { problem: TemplateProblem } {
  const part = (type: string) => (t.components || []).find(c => String(c?.type).toUpperCase() === type)
  const header = part('HEADER')
  const body = String(part('BODY')?.text || '')
  if (!body) return { problem: 'template_not_found' }
  if (header && String(header.format || 'TEXT').toUpperCase() !== 'TEXT') return { problem: 'template_media' }
  const names = Array.from(new Set((body.match(VARIABLE) || []).map(m => m.replace(/[{}\s]/g, ''))))
  const value = (name: string) => params[/^\d+$/.test(name) ? Number(name) - 1 : names.indexOf(name)]
  const links = (part('BUTTONS')?.buttons || []).map(b => (b.url || b.phone_number ? `${b.text || ''}: ${b.url || b.phone_number}` : ''))
  // The step has values for the body only.
  if (names.some(n => value(n) === undefined) || [header?.text, ...links].some(s => /\{\{/.test(s || ''))) return { problem: 'template_values' }
  const filled = body.replace(VARIABLE, (_m, name: string) => cleanTemplateParam(value(name)))
  return { text: [header?.text, filled, part('FOOTER')?.text, links.filter(Boolean).join('\n')].map(s => (s || '').trim()).filter(Boolean).join('\n\n') }
}

/** Connected official numbers whose templates can be read. */
export async function officialNumbers(db: DB, userId: string): Promise<Array<{ waba_id: string; access_token: string }>> {
  const rows = check(await db.from('whatsapp_instances').select('waba_id, access_token, instance_type, type').eq('user_id', userId).eq('status', 'connected').limit(50)) || []
  const out = new Map<string, { waba_id: string; access_token: string }>()
  for (const i of rows) if (resolveProvider(i) === 'cloud_api' && i.waba_id && i.access_token) out.set(i.waba_id, { waba_id: i.waba_id, access_token: i.access_token })
  return Array.from(out.values())
}

const cache = new Map<string, { list: MetaTemplate[]; exp: number }>()

async function templatesOf(userId: string, n: { waba_id: string; access_token: string }): Promise<MetaTemplate[]> {
  const key = `${userId}:${n.waba_id}`
  const hit = cache.get(key)
  if (hit && hit.exp > Date.now()) return hit.list
  const list = ((await getMessageTemplates(n.waba_id, n.access_token))?.data || []) as MetaTemplate[]
  if (cache.size > 200) cache.clear()
  cache.set(key, { list, exp: Date.now() + 2 * 60_000 })
  return list
}

/**
 * Names of the variables in an approved template's body ("1", "2" … or words), in
 * order. Null when it cannot be read or is not there: the caller sends what it has.
 */
export async function templateVariables(userId: string, number: { waba_id?: string | null; access_token?: string | null }, tpl: { name: string; language: string }): Promise<string[] | null> {
  if (!number.waba_id || !number.access_token) return null
  const list = await templatesOf(userId, { waba_id: number.waba_id, access_token: number.access_token }).catch(() => null)
  for (const language of templateLanguageOrder(tpl.language)) {
    const t = list?.find(x => x?.name === tpl.name && x.language === language && x.status === 'APPROVED')
    if (!t) continue
    const body = String((t.components || []).find(c => String(c?.type).toUpperCase() === 'BODY')?.text || '')
    const names = Array.from(new Set((body.match(VARIABLE) || []).map(m => m.replace(/[{}\s]/g, ''))))
    return names.every(n => /^\d+$/.test(n)) ? names.sort((a, b) => Number(a) - Number(b)) : names
  }
  return null
}

/** The approved template's text from an official number of the account. Throws when Meta is out of reach for now. */
export async function approvedTemplateText(db: DB, userId: string, tpl: { name: string; language: string; params: string[] }): Promise<{ text: string } | { problem: TemplateProblem }> {
  const numbers = await officialNumbers(db, userId)
  if (!numbers.length) return { problem: 'template_needs_official' }
  let refused = false
  for (const n of numbers) {
    let list: MetaTemplate[]
    try { list = await templatesOf(userId, n) } catch (e) {
      const status = (e as { response?: { status?: number } })?.response?.status || 0
      if (status < 400 || status === 429 || status >= 500) throw new Error('Templates could not be read from Meta')
      refused = true // This number's token no longer works.
      continue
    }
    for (const language of templateLanguageOrder(tpl.language)) {
      const t = list.find(x => x?.name === tpl.name && x.language === language && x.status === 'APPROVED')
      if (t) return templateText(t, tpl.params)
    }
  }
  return { problem: refused ? 'template_unreadable' : 'template_not_found' }
}
