// Validation of AI video templates and campaigns (pure).
import type { AudienceLimit } from '@/lib/governance/scope-logic'
import { sanitizeOverlay } from './text'

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const LANGS = ['en', 'ar', 'fr', 'tr']
export const ASPECTS = ['9:16', '16:9', '1:1'] as const

export type Parse = { ok: true; values: Record<string, unknown> } | { ok: false; field: string }

export function parseTemplateInput(b: Record<string, unknown>, opts: { partial: boolean; kind?: 'overlay' | 'avatar' }): Parse {
  const v: Record<string, unknown> = {}
  const kind = (opts.partial ? opts.kind : b.kind) as 'overlay' | 'avatar' | undefined
  if (!opts.partial) {
    if (kind !== 'overlay' && kind !== 'avatar') return { ok: false, field: 'kind' }
    v.kind = kind
    if (kind === 'overlay') v.provider = 'render'
    else { if (!['heygen', 'did', 'synthesia'].includes(String(b.provider))) return { ok: false, field: 'provider' }; v.provider = b.provider }
  }
  if (!opts.partial || 'name' in b) { const n = str(b.name, 120); if (!n) return { ok: false, field: 'name' }; v.name = n }
  if ('language' in b) { if (!LANGS.includes(String(b.language))) return { ok: false, field: 'language' }; v.language = b.language }
  if ('default_offer' in b) v.default_offer = str(b.default_offer, 120) || null
  if ('caption' in b) v.caption = str(b.caption, 900) || null
  if ('cta_label' in b) v.cta_label = str(b.cta_label, 40) || null
  if ('cta_url' in b) { const u = str(b.cta_url, 500); if (u && !/^https:\/\/[^\s<>"]+$/i.test(u)) return { ok: false, field: 'cta_url' }; v.cta_url = u || null }
  if ('is_archived' in b) v.is_archived = b.is_archived === true
  if (kind === 'overlay') {
    if ('overlay' in b) v.overlay = sanitizeOverlay(b.overlay)
    else if (!opts.partial) v.overlay = sanitizeOverlay({})
  }
  if (kind === 'avatar') {
    if (!opts.partial || 'avatar_id' in b) {
      const a = str(b.avatar_id, 500)
      if (!a || !/^[A-Za-z0-9_:./?=&%-]{2,500}$/.test(a)) return { ok: false, field: 'avatar_id' }
      if (b.provider === 'did' && !/^https:\/\//.test(a)) return { ok: false, field: 'avatar_id' }
      v.avatar_id = a
    }
    if ('voice_id' in b) { const s = str(b.voice_id, 120); if (s && !/^[A-Za-z0-9_.:-]{2,120}$/.test(s)) return { ok: false, field: 'voice_id' }; v.voice_id = s || null }
    if (!opts.partial || 'script' in b) { const s = str(b.script, 1500); if (s.length < 5) return { ok: false, field: 'script' }; v.script = s }
    if ('aspect' in b) { if (!(ASPECTS as readonly string[]).includes(String(b.aspect))) return { ok: false, field: 'aspect' }; v.aspect = b.aspect }
    if ('background' in b) { const s = str(b.background, 40); if (s && !/^(#[0-9a-fA-F]{6}|[a-z_]{2,40})$/.test(s)) return { ok: false, field: 'background' }; v.background = s || null }
  }
  return { ok: true, values: v }
}

export interface AudienceInput { contact_ids?: string[]; tags?: string[]; tag_operator?: 'any' | 'all'; segment_id?: string; all?: boolean; limit?: AudienceLimit }

export function parseAudience(raw: unknown): AudienceInput | null {
  const a = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const uuid = (s: unknown) => typeof s === 'string' && /^[0-9a-f-]{36}$/i.test(s)
  if (Array.isArray(a.contact_ids)) {
    const ids = Array.from(new Set(a.contact_ids.filter(uuid) as string[])).slice(0, 5000)
    return ids.length ? { contact_ids: ids } : null
  }
  if (uuid(a.segment_id)) return { segment_id: a.segment_id as string }
  if (Array.isArray(a.tags) && a.tags.length) {
    const tags = a.tags.map(t => str(t, 60)).filter(Boolean).slice(0, 20)
    return tags.length ? { tags, tag_operator: a.tag_operator === 'all' ? 'all' : 'any' } : null
  }
  if (a.all === true) return { all: true }
  return null
}

export function parseCampaignInput(b: Record<string, unknown>): Parse {
  const name = str(b.name, 120)
  if (!name) return { ok: false, field: 'name' }
  if (typeof b.template_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(b.template_id)) return { ok: false, field: 'template_id' }
  const audience = parseAudience(b.audience)
  if (!audience) return { ok: false, field: 'audience' }
  const v: Record<string, unknown> = {
    name, template_id: b.template_id, audience,
    offer: str(b.offer, 120) || null,
    delivery: b.delivery === 'link' ? 'link' : 'video',
    send_when_ready: b.send_when_ready !== false,
  }
  if (b.instance_id !== undefined && b.instance_id !== null && b.instance_id !== '') {
    if (typeof b.instance_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(b.instance_id)) return { ok: false, field: 'instance_id' }
    v.instance_id = b.instance_id
  }
  const tpl = str(b.wa_template_name, 512)
  if (tpl && !/^[a-z0-9_]{1,512}$/.test(tpl)) return { ok: false, field: 'wa_template_name' }
  v.wa_template_name = tpl || null
  const tl = str(b.wa_template_lang, 10)
  if (tl && !/^[a-z]{2,3}(_[A-Z]{2})?$/.test(tl)) return { ok: false, field: 'wa_template_lang' }
  v.wa_template_lang = tl || 'en'
  return { ok: true, values: v }
}
