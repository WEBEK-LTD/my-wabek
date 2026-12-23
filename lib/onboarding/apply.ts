// Template packs (#46): server side — snapshot, preview, apply, uninstall.
//
// Apply goes only through the existing tables and helpers: pipelines through
// lib/crm/deals.ts createPipeline (plan limits included), custom fields into
// crm_field_definitions (sanitizeFieldDefinition), quick replies, automation
// flows (validated with lib/automation-engine automationFlowSchema, always
// inactive), appointment services, knowledge-base drafts. Every object is
// recorded in template_pack_items, so applying twice creates nothing new.
//
// Uninstall leaves user data: it removes only what the pack created AND what is
// still unused and unchanged (an empty pipeline, a field no contact uses, a
// quick reply / automation / draft article as the pack wrote it, a service with
// no appointments). Everything else stays and is listed as kept.
import { supabaseAdmin } from '@/lib/supabase'
import { getUserPlanOrThrow } from '@/lib/middleware'
import { isMissingDbObject } from '@/lib/db-compat'
import { crmLimitsFromPlan } from '@/lib/crm/plan'
import { crmPlanFeatures } from '@/lib/crm/contacts-plan'
import { sanitizeFieldDefinition } from '@/lib/crm/core'
import { CrmError, createPipeline, deletePipeline } from '@/lib/crm/deals'
import { automationFlowSchema } from '@/lib/automation-engine'
import { slugify } from '@/lib/crm-support/kb-search'
import { uniqueSlug } from '@/lib/crm-support/kb-api'
import { forgetKb } from '@/lib/crm-support/kb'
import type { IndustryPack, LifecycleKey, PackItemKind, PackLang } from './packs/types'
import { automationNodes, emptySnapshot, mergeLifecycleLabels, norm, planPack, summarize, type PackCaps, type PackSnapshot, type PlannedItem, type PlanSummary } from './pack-plan'
import { planLimitValue } from '@/lib/plan-limits'

type DB = ReturnType<typeof supabaseAdmin>

export class PackError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}

const n = (v: unknown, fallback = 0) => { const x = parseInt(String(v ?? ''), 10); return Number.isFinite(x) ? x : fallback }

export function capsFromPlan(plan: Record<string, unknown> | null): PackCaps {
  const crm = crmLimitsFromPlan(plan)
  const cf = crmPlanFeatures(plan)
  return {
    crm: crm.allowCrm,
    maxPipelines: crm.maxPipelines,
    crmCustomers: cf.allow_crm_customers,
    maxFields: cf.max_crm_custom_fields,
    maxQuickReplies: plan ? planLimitValue(plan, 'max_quick_replies') : -1,
    automation: plan ? plan.allow_automation !== false : true,
    appointments: plan?.allow_appointments === true,
    knowledgeBase: plan?.allow_knowledge_base === true,
    maxArticles: (() => { const x = n(plan?.max_kb_articles, 0); return x < 0 ? -1 : x })(),
  }
}

const tolerate = <T>(r: { data: T | null; error: unknown }): T | null => {
  if (r.error && !isMissingDbObject(r.error)) throw r.error
  return r.error ? null : r.data
}

export async function loadInstall(db: DB, ownerId: string, packId: string) {
  const r = await db.from('template_pack_installs').select('*').eq('user_id', ownerId).eq('pack_id', packId).maybeSingle()
  if (r.error) {
    if (isMissingDbObject(r.error)) throw new PackError(503, 'not_migrated', 'Template packs are not set up yet')
    throw r.error
  }
  return r.data as { id: string; status: string; language: string; summary: Record<string, unknown>; installed_at: string; uninstalled_at: string | null } | null
}

/** Which refs of the pack items still exist, by table. */
async function aliveRefs(db: DB, ownerId: string, items: { kind: string; ref_id: string | null }[]): Promise<Set<string>> {
  const byTable: Record<string, string> = {
    pipeline: 'crm_pipelines', field: 'crm_field_definitions', quick_reply: 'quick_replies', automation: 'automation_flows',
    appointment_service: 'appointment_services', kb_article: 'kb_articles',
  }
  const alive = new Set<string>()
  for (const [kind, table] of Object.entries(byTable)) {
    const ids = items.filter(i => i.kind === kind && i.ref_id).map(i => i.ref_id as string)
    if (!ids.length) continue
    const rows = tolerate(await db.from(table).select('id').eq('user_id', ownerId).in('id', ids)) as { id: string }[] | null
    for (const r of rows || []) alive.add(r.id)
  }
  return alive
}

export async function loadSnapshot(db: DB, ownerId: string, pack: IndustryPack, installId: string | null): Promise<PackSnapshot> {
  const snap = emptySnapshot()
  if (installId) {
    const items = tolerate(await db.from('template_pack_items').select('kind, item_key, ref_id, state').eq('install_id', installId)) as { kind: string; item_key: string; ref_id: string | null; state: string }[] | null
    const alive = await aliveRefs(db, ownerId, items || [])
    for (const i of items || []) {
      // A ref the user deleted counts as not installed (re-apply recreates it).
      if (i.ref_id && !alive.has(i.ref_id)) continue
      snap.installed[`${i.kind}:${i.item_key}`] = i.ref_id
    }
  }
  const [pipes, fields, qrs, autos, services, articles, settings] = await Promise.all([
    db.from('crm_pipelines').select('id, name').eq('user_id', ownerId),
    db.from('crm_field_definitions').select('id, key').eq('user_id', ownerId),
    db.from('quick_replies').select('id, shortcut').eq('user_id', ownerId),
    db.from('automation_flows').select('id, name').eq('user_id', ownerId),
    db.from('appointment_services').select('id, name').eq('user_id', ownerId),
    db.from('kb_articles').select('id, title').eq('user_id', ownerId),
    db.from('crm_settings').select('lifecycle_labels').eq('user_id', ownerId).maybeSingle(),
  ])
  for (const p of (tolerate(pipes) || []) as { id: string; name: string }[]) snap.pipelinesByName[norm(p.name)] = p.id
  for (const f of (tolerate(fields) || []) as { id: string; key: string }[]) snap.fieldsByKey[f.key] = f.id
  for (const q of (tolerate(qrs) || []) as { id: string; shortcut: string | null }[]) if (q.shortcut) snap.quickRepliesByShortcut[norm(q.shortcut)] = q.id
  for (const a of (tolerate(autos) || []) as { id: string; name: string }[]) snap.automationsByName[norm(a.name)] = a.id
  for (const s of (tolerate(services) || []) as { id: string; name: string }[]) snap.servicesByName[norm(s.name)] = s.id
  for (const a of (tolerate(articles) || []) as { id: string; title: string }[]) snap.articlesByTitle[norm(a.title)] = a.id
  const labels = (tolerate(settings) as { lifecycle_labels?: Record<string, string> } | null)?.lifecycle_labels
  if (labels && typeof labels === 'object') snap.lifecycleLabels = labels as Partial<Record<LifecycleKey, string>>
  snap.counts = {
    pipelines: ((tolerate(pipes) || []) as unknown[]).length,
    fields: ((tolerate(fields) || []) as unknown[]).length,
    quickReplies: ((tolerate(qrs) || []) as unknown[]).length,
    articles: ((tolerate(articles) || []) as unknown[]).length,
  }
  return snap
}

export interface PackPreview { items: PlannedItem[]; summary: PlanSummary; install: Awaited<ReturnType<typeof loadInstall>> }

export async function previewPack(ownerId: string, pack: IndustryPack, lang: PackLang): Promise<PackPreview> {
  const db = supabaseAdmin()
  const install = await loadInstall(db, ownerId, pack.id)
  const caps = capsFromPlan(await getUserPlanOrThrow(ownerId))
  const snap = await loadSnapshot(db, ownerId, pack, install?.status === 'installed' ? install.id : null)
  const items = planPack(pack, lang, snap, caps)
  return { items, summary: summarize(items), install }
}

export interface ApplyResult { items: (PlannedItem & { result: 'created' | 'installed' | 'adopted' | 'stored' | 'skipped' | 'failed'; error?: string })[]; summary: Record<string, number> }

/** Installs the pack (idempotent). Never throws for a single item: it is reported as failed. */
export async function applyPack(ownerId: string, actorId: string | null, pack: IndustryPack, lang: PackLang): Promise<ApplyResult> {
  const db = supabaseAdmin()
  const plan = await getUserPlanOrThrow(ownerId)
  const caps = capsFromPlan(plan)
  let install = await loadInstall(db, ownerId, pack.id)
  // A pack that was uninstalled starts over: old items are gone, existing objects are adopted by name.
  const snap = await loadSnapshot(db, ownerId, pack, install?.status === 'installed' ? install.id : null)
  const planned = planPack(pack, lang, snap, caps)

  const now = new Date().toISOString()
  if (!install) {
    const r = await db.from('template_pack_installs').insert({ user_id: ownerId, pack_id: pack.id, pack_version: pack.version, language: lang, status: 'installed', installed_by: actorId, installed_at: now, updated_at: now }).select('*').single()
    if (r.error) {
      if ((r.error as { code?: string }).code === '23505') install = await loadInstall(db, ownerId, pack.id)
      else throw r.error
    } else install = r.data
  } else {
    if (install.status !== 'installed') await db.from('template_pack_items').delete().eq('install_id', install.id)
    const r = await db.from('template_pack_installs').update({ status: 'installed', language: lang, pack_version: pack.version, installed_by: actorId, installed_at: install.status === 'installed' ? install.installed_at : now, uninstalled_at: null, updated_at: now }).eq('id', install.id)
    if (r.error) throw r.error
  }
  const installId = install!.id

  const record = async (kind: PackItemKind, key: string, refId: string | null, state: 'created' | 'existing' | 'stored', data: Record<string, unknown> = {}) => {
    const r = await db.from('template_pack_items').upsert({ user_id: ownerId, install_id: installId, kind, item_key: key, ref_id: refId, state, data }, { onConflict: 'install_id,kind,item_key' })
    if (r.error) throw r.error
  }

  const results: ApplyResult['items'] = []
  let lifecycleChanged = false
  let labels = { ...snap.lifecycleLabels }
  const currency = await accountCurrency(db, ownerId)

  for (const item of planned) {
    try {
      if (item.action === 'installed') { results.push({ ...item, result: 'installed' }); continue }
      if (item.action === 'skip') { results.push({ ...item, result: 'skipped' }); continue }
      if (item.action === 'adopt') {
        if (item.kind !== 'lifecycle') await record(item.kind, item.key, item.refId || null, 'existing')
        results.push({ ...item, result: 'adopted' }); continue
      }
      if (item.action === 'store') {
        await record(item.kind, item.key, null, 'stored', storedData(pack, item, lang))
        results.push({ ...item, result: 'stored' }); continue
      }
      // create
      const refId = await createItem(db, ownerId, actorId, pack, item, lang, currency)
      if (item.kind === 'lifecycle') { labels = mergeLifecycleLabels(labels, { ...pack, lifecycle: { [item.key]: pack.lifecycle[item.key as LifecycleKey] } } as IndustryPack, lang); lifecycleChanged = true }
      await record(item.kind, item.key, refId, 'created', createdData(pack, item, lang))
      results.push({ ...item, result: 'created', refId })
    } catch (e) {
      const err = e as Error & { code?: string }
      if (e instanceof CrmError && /plan_limit/.test(e.code)) { results.push({ ...item, action: 'skip', reason: 'plan_limit', result: 'skipped' }); continue }
      console.error(`[onboarding/apply] ${pack.id} ${item.kind}:${item.key} failed:`, err?.message)
      results.push({ ...item, result: 'failed', error: err?.code || 'error' })
    }
  }
  if (lifecycleChanged) {
    const r = await db.from('crm_settings').upsert({ user_id: ownerId, lifecycle_labels: labels, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
    if (r.error) console.error('[onboarding/apply] lifecycle labels:', r.error.message)
  }
  if (results.some(r => r.kind === 'kb_article' && r.result === 'created')) forgetKb(ownerId)

  const summary: Record<string, number> = { created: 0, installed: 0, adopted: 0, stored: 0, skipped: 0, failed: 0 }
  for (const r of results) summary[r.result]++
  await db.from('template_pack_installs').update({ summary, updated_at: new Date().toISOString() }).eq('id', installId)
  return { items: results, summary }
}

async function accountCurrency(db: DB, ownerId: string): Promise<string> {
  const r = await db.from('crm_pipelines').select('currency, is_default').eq('user_id', ownerId).order('is_default', { ascending: false }).limit(1)
  const c = (r.data?.[0] as { currency?: string } | undefined)?.currency
  return c && /^[A-Z]{3}$/.test(c) ? c : 'USD'
}

function storedData(pack: IndustryPack, item: PlannedItem, lang: PackLang): Record<string, unknown> {
  if (item.kind === 'tag') return { name: pack.tags.find(t => t.key === item.key)?.name[lang] }
  if (item.kind === 'message_template') {
    const m = pack.messageTemplates.find(t => t.key === item.key)!
    return { name: m.name, category: m.category, language: lang, body: m.body[lang], variables: m.variables.map(v => v[lang]) }
  }
  if (item.kind === 'automation_preset') {
    const a = pack.automations.find(x => x.key === item.key)!
    return { name: a.name[lang], keywords: a.keywords[lang], reply: a.reply[lang], tag: a.tag ? pack.tags.find(t => t.key === a.tag)?.name[lang] || null : null }
  }
  return {}
}

/** What the pack wrote, kept to tell later whether the user changed it (uninstall). */
function createdData(pack: IndustryPack, item: PlannedItem, lang: PackLang): Record<string, unknown> {
  if (item.kind === 'quick_reply') { const q = pack.quickReplies.find(x => x.key === item.key)!; return { title: q.title[lang], message: q.message[lang] } }
  if (item.kind === 'automation') { const a = pack.automations.find(x => x.key === item.key)!; return { name: a.name[lang], reply: a.reply[lang] } }
  if (item.kind === 'kb_article') { const a = pack.articles.find(x => x.key === item.key)!; return { title: a.title[lang], body: a.body[lang] } }
  if (item.kind === 'appointment_service') { const s = pack.services.find(x => x.key === item.key)!; return { name: s.name[lang], duration_min: s.duration_min, price: s.price } }
  if (item.kind === 'lifecycle') return { label: pack.lifecycle[item.key as LifecycleKey]?.[lang] }
  return {}
}

async function createItem(db: DB, ownerId: string, actorId: string | null, pack: IndustryPack, item: PlannedItem, lang: PackLang, currency: string): Promise<string | null> {
  const must = <T>(r: { data: T | null; error: unknown }): T => { if (r.error) throw r.error; return r.data as T }
  switch (item.kind) {
    case 'pipeline': {
      const p = pack.pipelines.find(x => x.key === item.key)!
      const created = await createPipeline(ownerId, { name: p.name[lang], currency: p.currency || currency, stages: p.stages.map(s => ({ name: s.name[lang], color: s.color, probability: s.probability })) })
      return created.id
    }
    case 'field': {
      const f = pack.fields.find(x => x.key === item.key)!
      const r = sanitizeFieldDefinition({ key: f.key, label: f.label[lang], type: f.type, options: f.options?.[lang] || [], currency: f.currency || (f.type === 'currency' ? currency : undefined) })
      if (!r.ok) throw Object.assign(new Error('invalid field'), { code: r.error })
      const { count } = await db.from('crm_field_definitions').select('id', { count: 'exact', head: true }).eq('user_id', ownerId)
      const row = must(await db.from('crm_field_definitions').insert({ user_id: ownerId, ...r.def, position: count || 0 }).select('id').single()) as { id: string }
      return row.id
    }
    case 'lifecycle': return null
    case 'quick_reply': {
      const q = pack.quickReplies.find(x => x.key === item.key)!
      const row = must(await db.from('quick_replies').insert({ user_id: ownerId, title: q.title[lang].slice(0, 200), message: q.message[lang].slice(0, 4096), shortcut: q.shortcut.slice(0, 50), tags: [pack.id] }).select('id').single()) as { id: string }
      return row.id
    }
    case 'automation': {
      const a = pack.automations.find(x => x.key === item.key)!
      const tag = a.tag ? pack.tags.find(t => t.key === a.tag)?.name[lang] : null
      // Same validation as POST /api/automation; installed inactive for review.
      const body = automationFlowSchema.parse({ name: a.name[lang], instance_id: null, trigger_type: 'keyword', trigger_value: a.keywords[lang], nodes: automationNodes(a.reply[lang], tag), is_active: false })
      const keywords = String(body.trigger_value || '').split(/[,،]/).map(s => s.trim()).filter(Boolean).join(', ')
      const row = must(await db.from('automation_flows').insert({ user_id: ownerId, trigger_count: 0, ...body, trigger_value: keywords || null }).select('id').single()) as { id: string }
      return row.id
    }
    case 'appointment_service': {
      const s = pack.services.find(x => x.key === item.key)!
      const { count } = await db.from('appointment_services').select('id', { count: 'exact', head: true }).eq('user_id', ownerId)
      const row = must(await db.from('appointment_services').insert({ user_id: ownerId, name: s.name[lang].slice(0, 200), description: s.description?.[lang] || null, duration_min: s.duration_min, price: s.price, sort_order: count || 0 }).select('id').single()) as { id: string }
      return row.id
    }
    case 'kb_article': {
      const a = pack.articles.find(x => x.key === item.key)!
      const slug = await uniqueSlug(ownerId, slugify(a.title[lang], `${pack.id}-${a.key}`.replace(/_/g, '-')))
      const row = must(await db.from('kb_articles').insert({ user_id: ownerId, title: a.title[lang].slice(0, 200), slug, body: a.body[lang], language: lang, tags: [pack.id], status: 'draft', created_by: actorId }).select('id').single()) as { id: string }
      return row.id
    }
    default: return null
  }
}

export interface UninstallResult { removed: { kind: string; key: string }[]; kept: { kind: string; key: string; reason: 'in_use' | 'changed' | 'existing' | 'last_pipeline' }[] }

/** Detaches the pack; deletes only what it created that is still unused and unchanged. */
export async function uninstallPack(ownerId: string, packId: string): Promise<UninstallResult> {
  const db = supabaseAdmin()
  const install = await loadInstall(db, ownerId, packId)
  if (!install || install.status !== 'installed') throw new PackError(404, 'not_installed', 'This template pack is not installed')
  const items = (tolerate(await db.from('template_pack_items').select('*').eq('install_id', install.id)) || []) as { kind: string; item_key: string; ref_id: string | null; state: string; data: Record<string, unknown> }[]
  const out: UninstallResult = { removed: [], kept: [] }
  const keep = (i: { kind: string; item_key: string }, reason: UninstallResult['kept'][number]['reason']) => out.kept.push({ kind: i.kind, key: i.item_key, reason })
  const removed = (i: { kind: string; item_key: string }) => out.removed.push({ kind: i.kind, key: i.item_key })

  for (const i of items) {
    if (i.state === 'stored') { removed(i); continue } // presets / drafts only lived in the pack
    if (i.state !== 'created' || !i.ref_id) { if (i.state === 'existing') keep(i, 'existing'); continue }
    try {
      switch (i.kind) {
        case 'pipeline': {
          const { count } = await db.from('crm_deals').select('id', { count: 'exact', head: true }).eq('user_id', ownerId).eq('pipeline_id', i.ref_id)
          if (count) { keep(i, 'in_use'); break }
          try { await deletePipeline(ownerId, i.ref_id); removed(i) } catch (e) {
            if (e instanceof CrmError && e.status === 409) keep(i, 'last_pipeline')
            else if (e instanceof CrmError && e.status === 404) removed(i)
            else throw e
          }
          break
        }
        case 'field': {
          const def = (await db.from('crm_field_definitions').select('key').eq('id', i.ref_id).eq('user_id', ownerId).maybeSingle()).data as { key: string } | null
          if (!def) { removed(i); break }
          const { count } = await db.from('contacts').select('id', { count: 'exact', head: true }).eq('user_id', ownerId).not(`variables->>${def.key}`, 'is', null)
          if (count) { keep(i, 'in_use'); break }
          await db.from('crm_field_definitions').delete().eq('id', i.ref_id).eq('user_id', ownerId)
          removed(i); break
        }
        case 'quick_reply': {
          const q = (await db.from('quick_replies').select('title, message').eq('id', i.ref_id).eq('user_id', ownerId).maybeSingle()).data as { title: string; message: string } | null
          if (!q) { removed(i); break }
          if (q.title !== i.data.title || q.message !== i.data.message) { keep(i, 'changed'); break }
          await db.from('quick_replies').delete().eq('id', i.ref_id).eq('user_id', ownerId)
          removed(i); break
        }
        case 'automation': {
          const a = (await db.from('automation_flows').select('name, is_active, trigger_count, nodes').eq('id', i.ref_id).eq('user_id', ownerId).maybeSingle()).data as { name: string; is_active: boolean; trigger_count: number | null; nodes: { type: string; data?: { text?: string } }[] } | null
          if (!a) { removed(i); break }
          const reply = (a.nodes || []).find(x => x.type === 'send_message')?.data?.text
          if (a.is_active || (a.trigger_count || 0) > 0) { keep(i, 'in_use'); break }
          if (a.name !== i.data.name || reply !== i.data.reply) { keep(i, 'changed'); break }
          await db.from('automation_flows').delete().eq('id', i.ref_id).eq('user_id', ownerId)
          removed(i); break
        }
        case 'appointment_service': {
          const { count } = await db.from('appointments').select('id', { count: 'exact', head: true }).eq('user_id', ownerId).eq('service_id', i.ref_id)
          if (count) { keep(i, 'in_use'); break }
          const s = (await db.from('appointment_services').select('name, duration_min, price').eq('id', i.ref_id).eq('user_id', ownerId).maybeSingle()).data as { name: string; duration_min: number; price: number } | null
          if (!s) { removed(i); break }
          if (s.name !== i.data.name || s.duration_min !== i.data.duration_min || Number(s.price) !== Number(i.data.price)) { keep(i, 'changed'); break }
          await db.from('appointment_services').delete().eq('id', i.ref_id).eq('user_id', ownerId)
          removed(i); break
        }
        case 'kb_article': {
          const a = (await db.from('kb_articles').select('title, body, status').eq('id', i.ref_id).eq('user_id', ownerId).maybeSingle()).data as { title: string; body: string; status: string } | null
          if (!a) { removed(i); break }
          if (a.status !== 'draft' || a.title !== i.data.title || a.body !== i.data.body) { keep(i, 'changed'); break }
          await db.from('kb_articles').delete().eq('id', i.ref_id).eq('user_id', ownerId)
          forgetKb(ownerId)
          removed(i); break
        }
        default: keep(i, 'changed')
      }
    } catch (e) {
      console.error(`[onboarding/uninstall] ${packId} ${i.kind}:${i.item_key}:`, (e as Error)?.message)
      keep(i, 'in_use')
    }
  }
  // Lifecycle labels the pack set are account wording now — kept, not tracked.
  await db.from('template_pack_items').delete().eq('install_id', install.id)
  const now = new Date().toISOString()
  await db.from('template_pack_installs').update({ status: 'uninstalled', uninstalled_at: now, updated_at: now, summary: { removed: out.removed.length, kept: out.kept.length } }).eq('id', install.id)
  return out
}
