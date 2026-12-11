// Template packs (#46): pure planning. Given a pack, a language, what the
// account already has (snapshot) and what its plan allows (caps), decide for
// every pack item whether apply creates it, finds it (already installed by this
// pack), adopts an existing object of the same name, stores it for later, or
// skips it (plan feature / limit). The preview shows exactly this plan and the
// executor (apply.ts) carries it out — so preview and apply never disagree.
// No server-only imports: unit-tested in tests/onboarding.
import type { IndustryPack, LifecycleKey, PackItemKind, PackLang } from './packs/types'

export type PlanAction = 'create' | 'installed' | 'adopt' | 'store' | 'skip'
export type SkipReason = 'plan_feature' | 'plan_limit' | 'not_available'

export interface PlannedItem {
  kind: PackItemKind
  key: string
  /** Display text in the chosen language. */
  label: string
  /** Secondary text (stage list, keywords, field type…). */
  detail?: string
  action: PlanAction
  reason?: SkipReason
  /** Feature the item needs when skipped for the plan (for an upgrade hint). */
  feature?: string
  /** Existing row (installed / adopt). */
  refId?: string | null
}

/** What already exists in the account (natural keys lower-cased / trimmed). */
export interface PackSnapshot {
  /** template_pack_items of this pack: `${kind}:${key}` → ref id (null for stored items) when the ref still exists. */
  installed: Record<string, string | null>
  pipelinesByName: Record<string, string>
  fieldsByKey: Record<string, string>
  quickRepliesByShortcut: Record<string, string>
  automationsByName: Record<string, string>
  servicesByName: Record<string, string>
  articlesByTitle: Record<string, string>
  lifecycleLabels: Partial<Record<LifecycleKey, string>>
  counts: { pipelines: number; fields: number; quickReplies: number; articles: number }
}

/** Plan capabilities that decide what a pack may create. -1 = unlimited. */
export interface PackCaps {
  crm: boolean
  maxPipelines: number
  crmCustomers: boolean
  maxFields: number
  /** <= 0 = unlimited (checkPlanLimit semantics for max_quick_replies). */
  maxQuickReplies: number
  automation: boolean
  appointments: boolean
  knowledgeBase: boolean
  maxArticles: number
}

export const norm = (s: string | null | undefined) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ')

const room = (limit: number, used: number) => limit < 0 || used < limit

export function emptySnapshot(): PackSnapshot {
  return {
    installed: {}, pipelinesByName: {}, fieldsByKey: {}, quickRepliesByShortcut: {}, automationsByName: {},
    servicesByName: {}, articlesByTitle: {}, lifecycleLabels: {}, counts: { pipelines: 0, fields: 0, quickReplies: 0, articles: 0 },
  }
}

/** Plan of one pack in one language. Order = install order. */
export function planPack(pack: IndustryPack, lang: PackLang, snap: PackSnapshot, caps: PackCaps): PlannedItem[] {
  const out: PlannedItem[] = []
  const used = { ...snap.counts }
  const inst = (kind: PackItemKind, key: string) => snap.installed[`${kind}:${key}`]
  const isInstalled = (kind: PackItemKind, key: string) => Object.prototype.hasOwnProperty.call(snap.installed, `${kind}:${key}`)

  for (const p of pack.pipelines) {
    const base = { kind: 'pipeline' as const, key: p.key, label: p.name[lang], detail: p.stages.map(s => s.name[lang]).join(' → ') }
    if (isInstalled('pipeline', p.key)) { out.push({ ...base, action: 'installed', refId: inst('pipeline', p.key) }); continue }
    const existing = snap.pipelinesByName[norm(p.name[lang])]
    if (existing) { out.push({ ...base, action: 'adopt', refId: existing }); continue }
    if (!caps.crm) { out.push({ ...base, action: 'skip', reason: 'plan_feature', feature: 'allow_crm' }); continue }
    if (!room(caps.maxPipelines, used.pipelines)) { out.push({ ...base, action: 'skip', reason: 'plan_limit', feature: 'max_pipelines' }); continue }
    used.pipelines++
    out.push({ ...base, action: 'create' })
  }

  for (const f of pack.fields) {
    const base = { kind: 'field' as const, key: f.key, label: f.label[lang], detail: f.type === 'select' ? (f.options?.[lang] || []).join(' · ') : f.type }
    if (isInstalled('field', f.key)) { out.push({ ...base, action: 'installed', refId: inst('field', f.key) }); continue }
    const existing = snap.fieldsByKey[f.key]
    if (existing) { out.push({ ...base, action: 'adopt', refId: existing }); continue }
    if (!caps.crmCustomers) { out.push({ ...base, action: 'skip', reason: 'plan_feature', feature: 'allow_crm_customers' }); continue }
    if (!room(caps.maxFields, used.fields)) { out.push({ ...base, action: 'skip', reason: 'plan_limit', feature: 'max_crm_custom_fields' }); continue }
    used.fields++
    out.push({ ...base, action: 'create' })
  }

  for (const [stage, l] of Object.entries(pack.lifecycle) as [LifecycleKey, NonNullable<IndustryPack['lifecycle'][LifecycleKey]>][]) {
    const base = { kind: 'lifecycle' as const, key: stage, label: l[lang], detail: stage }
    if (isInstalled('lifecycle', stage)) { out.push({ ...base, action: 'installed' }); continue }
    // The account already named this stage itself: keep its word.
    if (snap.lifecycleLabels[stage]) { out.push({ ...base, action: 'adopt', detail: snap.lifecycleLabels[stage] }); continue }
    if (!caps.crmCustomers) { out.push({ ...base, action: 'skip', reason: 'plan_feature', feature: 'allow_crm_customers' }); continue }
    out.push({ ...base, action: 'create' })
  }

  for (const t of pack.tags) {
    const base = { kind: 'tag' as const, key: t.key, label: t.name[lang] }
    out.push({ ...base, action: isInstalled('tag', t.key) ? 'installed' : 'store' })
  }

  for (const q of pack.quickReplies) {
    const base = { kind: 'quick_reply' as const, key: q.key, label: q.title[lang], detail: `/${q.shortcut}` }
    if (isInstalled('quick_reply', q.key)) { out.push({ ...base, action: 'installed', refId: inst('quick_reply', q.key) }); continue }
    const existing = snap.quickRepliesByShortcut[norm(q.shortcut)]
    if (existing) { out.push({ ...base, action: 'adopt', refId: existing }); continue }
    if (caps.maxQuickReplies > 0 && used.quickReplies >= caps.maxQuickReplies) { out.push({ ...base, action: 'skip', reason: 'plan_limit', feature: 'max_quick_replies' }); continue }
    used.quickReplies++
    out.push({ ...base, action: 'create' })
  }

  for (const m of pack.messageTemplates) {
    const base = { kind: 'message_template' as const, key: m.key, label: m.name, detail: m.category }
    out.push({ ...base, action: isInstalled('message_template', m.key) ? 'installed' : 'store' })
  }

  for (const a of pack.automations) {
    const base = { label: a.name[lang], detail: a.keywords[lang] }
    if (isInstalled('automation', a.key)) { out.push({ ...base, kind: 'automation', key: a.key, action: 'installed', refId: inst('automation', a.key) }); continue }
    const existing = snap.automationsByName[norm(a.name[lang])]
    if (existing) { out.push({ ...base, kind: 'automation', key: a.key, action: 'adopt', refId: existing }); continue }
    // Without the automation feature the preset is kept and installed later (re-apply).
    if (!caps.automation) {
      out.push({ ...base, kind: 'automation_preset', key: a.key, action: isInstalled('automation_preset', a.key) ? 'installed' : 'store', reason: 'plan_feature', feature: 'allow_automation' })
      continue
    }
    out.push({ ...base, kind: 'automation', key: a.key, action: 'create' })
  }

  for (const s of pack.services) {
    const base = { kind: 'appointment_service' as const, key: s.key, label: s.name[lang], detail: String(s.duration_min) }
    if (isInstalled('appointment_service', s.key)) { out.push({ ...base, action: 'installed', refId: inst('appointment_service', s.key) }); continue }
    const existing = snap.servicesByName[norm(s.name[lang])]
    if (existing) { out.push({ ...base, action: 'adopt', refId: existing }); continue }
    if (!caps.appointments) { out.push({ ...base, action: 'skip', reason: 'plan_feature', feature: 'allow_appointments' }); continue }
    out.push({ ...base, action: 'create' })
  }

  for (const a of pack.articles) {
    const base = { kind: 'kb_article' as const, key: a.key, label: a.title[lang] }
    if (isInstalled('kb_article', a.key)) { out.push({ ...base, action: 'installed', refId: inst('kb_article', a.key) }); continue }
    const existing = snap.articlesByTitle[norm(a.title[lang])]
    if (existing) { out.push({ ...base, action: 'adopt', refId: existing }); continue }
    if (!caps.knowledgeBase) { out.push({ ...base, action: 'skip', reason: 'plan_feature', feature: 'allow_knowledge_base' }); continue }
    if (!room(caps.maxArticles, used.articles)) { out.push({ ...base, action: 'skip', reason: 'plan_limit', feature: 'max_kb_articles' }); continue }
    used.articles++
    out.push({ ...base, action: 'create' })
  }
  return out
}

export interface PlanSummary { create: number; installed: number; adopt: number; store: number; skip: number }

export function summarize(items: Pick<PlannedItem, 'action'>[]): PlanSummary {
  const s: PlanSummary = { create: 0, installed: 0, adopt: 0, store: 0, skip: 0 }
  for (const i of items) s[i.action]++
  return s
}

/** Automation nodes for a preset, in the shape lib/automation-engine.ts validates. */
export function automationNodes(reply: string, tag?: string | null): { id: string; type: 'send_message' | 'tag_contact' | 'end'; data: Record<string, string>; next?: string }[] {
  const nodes: { id: string; type: 'send_message' | 'tag_contact' | 'end'; data: Record<string, string>; next?: string }[] = [
    { id: 'n1', type: 'send_message', data: { text: reply.slice(0, 4096) }, next: tag ? 'n2' : 'n3' },
  ]
  if (tag) nodes.push({ id: 'n2', type: 'tag_contact', data: { tag: tag.slice(0, 100) }, next: 'n3' })
  nodes.push({ id: 'n3', type: 'end', data: {} })
  return nodes
}

/** Lifecycle labels after apply: only stages without a label get the pack's word. */
export function mergeLifecycleLabels(current: Partial<Record<LifecycleKey, string>>, pack: IndustryPack, lang: PackLang): Partial<Record<LifecycleKey, string>> {
  const out = { ...current }
  for (const [stage, l] of Object.entries(pack.lifecycle) as [LifecycleKey, NonNullable<IndustryPack['lifecycle'][LifecycleKey]>][]) {
    if (!out[stage] && l[lang]) out[stage] = l[lang].slice(0, 40)
  }
  return out
}

/** Problems in a pack definition (empty = valid). Used by the unit tests. */
export function validatePack(pack: IndustryPack): string[] {
  const errs: string[] = []
  const langs: PackLang[] = ['en', 'ar', 'fr', 'tr']
  const l10n = (where: string, v: Record<string, string> | undefined) => {
    for (const l of langs) if (!v || typeof v[l] !== 'string' || !v[l].trim()) errs.push(`${where}: missing ${l}`)
  }
  const keys = new Set<string>()
  const uniq = (kind: string, key: string) => {
    if (!/^[a-z0-9_]{1,64}$/.test(key)) errs.push(`${kind}:${key}: bad key`)
    if (keys.has(`${kind}:${key}`)) errs.push(`${kind}:${key}: duplicate key`)
    keys.add(`${kind}:${key}`)
  }
  l10n('name', pack.name); l10n('description', pack.description)
  if (!/^#[0-9A-Fa-f]{6}$/.test(pack.accent)) errs.push('accent')
  for (const p of pack.pipelines) {
    uniq('pipeline', p.key); l10n(`pipeline ${p.key}`, p.name)
    if (p.stages.length < 2 || p.stages.length > 20) errs.push(`pipeline ${p.key}: stage count`)
    for (const s of p.stages) {
      l10n(`pipeline ${p.key} stage`, s.name)
      for (const l of langs) if ((s.name[l] || '').length > 60) errs.push(`pipeline ${p.key} stage too long (${l})`)
      if (!/^#[0-9A-Fa-f]{6}$/.test(s.color)) errs.push(`pipeline ${p.key}: stage colour`)
      if (!(s.probability >= 0 && s.probability <= 100)) errs.push(`pipeline ${p.key}: probability`)
    }
    for (const l of langs) if ((p.name[l] || '').length > 80) errs.push(`pipeline ${p.key} name too long (${l})`)
  }
  for (const f of pack.fields) {
    uniq('field', f.key); l10n(`field ${f.key}`, f.label)
    if (f.type === 'select') {
      const n = f.options?.en?.length || 0
      if (!n) errs.push(`field ${f.key}: no options`)
      for (const l of langs) if ((f.options?.[l]?.length || 0) !== n) errs.push(`field ${f.key}: options ${l}`)
    }
  }
  for (const [k, v] of Object.entries(pack.lifecycle)) l10n(`lifecycle ${k}`, v)
  for (const t of pack.tags) {
    uniq('tag', t.key); l10n(`tag ${t.key}`, t.name)
    for (const l of langs) if (/\s/.test(t.name[l] || '')) errs.push(`tag ${t.key}: spaces (${l})`)
  }
  const shortcuts = new Set<string>()
  for (const q of pack.quickReplies) {
    uniq('quick_reply', q.key); l10n(`quick_reply ${q.key}`, q.title); l10n(`quick_reply ${q.key} message`, q.message)
    if (!/^[a-z0-9_-]{1,30}$/.test(q.shortcut) || shortcuts.has(q.shortcut)) errs.push(`quick_reply ${q.key}: shortcut`)
    shortcuts.add(q.shortcut)
  }
  for (const m of pack.messageTemplates) {
    uniq('message_template', m.key)
    if (!/^[a-z0-9_]{1,60}$/.test(m.name)) errs.push(`template ${m.key}: name`)
    l10n(`template ${m.key}`, m.body)
    for (const l of langs) {
      const b = m.body[l] || ''
      const vars = Array.from(b.matchAll(/\{\{(\d+)\}\}/g)).map(x => Number(x[1]))
      const distinct = Array.from(new Set(vars)).sort((a, b2) => a - b2)
      if (distinct.length !== m.variables.length || distinct.some((v, i) => v !== i + 1)) errs.push(`template ${m.key}: variables (${l})`)
      if (/^\s*\{\{\d+\}\}/.test(b) || /\{\{\d+\}\}[\s.!?…]*$/.test(b)) errs.push(`template ${m.key}: starts or ends with a variable (${l})`)
      if (b.length > 1024) errs.push(`template ${m.key}: too long (${l})`)
    }
    for (const v of m.variables) l10n(`template ${m.key} variable`, v)
  }
  const tagKeys = new Set(pack.tags.map(t => t.key))
  for (const a of pack.automations) {
    uniq('automation', a.key); l10n(`automation ${a.key}`, a.name); l10n(`automation ${a.key} keywords`, a.keywords); l10n(`automation ${a.key} reply`, a.reply)
    if (a.tag && !tagKeys.has(a.tag)) errs.push(`automation ${a.key}: unknown tag ${a.tag}`)
  }
  for (const s of pack.services) {
    uniq('service', s.key); l10n(`service ${s.key}`, s.name)
    if (s.description) l10n(`service ${s.key} description`, s.description)
    if (!(s.duration_min >= 5 && s.duration_min <= 1440)) errs.push(`service ${s.key}: duration`)
    if (!(s.price >= 0)) errs.push(`service ${s.key}: price`)
  }
  for (const a of pack.articles) {
    uniq('article', a.key); l10n(`article ${a.key}`, a.title); l10n(`article ${a.key} body`, a.body)
    for (const l of langs) if ((a.title[l] || '').length > 200) errs.push(`article ${a.key}: title too long (${l})`)
  }
  return errs
}
