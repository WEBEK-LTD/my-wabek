// Sample data (#47): a few clearly-labelled contacts and deals so a new
// account can see the CRM working. Guarantees:
//   • every row has is_sample = true and the name says "(sample)" in the
//     account's language, so it is recognisable everywhere (lists, pickers);
//   • sample contacts are opted out and use the +999 prefix (not assigned to
//     any country by the ITU), so no campaign, bot or reply can reach anyone;
//   • deals are inserted directly (no deal.* webhooks to the account's systems);
//   • one call removes all of it (removeSampleData).
import { supabaseAdmin } from '@/lib/supabase'
import { isMissingDbObject } from '@/lib/db-compat'
import { listPipelines } from '@/lib/crm/deals'
import { positionBetween } from '@/lib/crm/logic'
import type { PackLang } from './packs/types'

type DB = ReturnType<typeof supabaseAdmin>

/** Reserved test prefix of sample phone numbers (ITU: +999 unassigned). */
export const SAMPLE_PHONE_PREFIX = '999'
export const isSamplePhone = (phone: string | null | undefined) => String(phone || '').replace(/\D/g, '').startsWith(SAMPLE_PHONE_PREFIX)

const SUFFIX: Record<PackLang, string> = { en: '(sample)', ar: '(عينة)', fr: '(exemple)', tr: '(örnek)' }

const PEOPLE: Record<PackLang, string[]> = {
  en: ['Layla Haddad', 'Omar Nasser', 'Emma Clarke', 'Youssef Benali', 'Sofia Rossi', 'Daniel Kim'],
  ar: ['ليلى حداد', 'عمر ناصر', 'سارة الخطيب', 'يوسف بنعلي', 'مريم العلي', 'خالد منصور'],
  fr: ['Layla Haddad', 'Omar Nasser', 'Camille Martin', 'Youssef Benali', 'Sofia Rossi', 'Lucas Petit'],
  tr: ['Layla Haddad', 'Ömer Nasser', 'Elif Yılmaz', 'Yusuf Benali', 'Zeynep Kaya', 'Can Demir'],
}

const DEALS: Record<PackLang, string[]> = {
  en: ['First order', 'Consultation request', 'Annual plan', 'Repeat purchase', 'Upgrade inquiry'],
  ar: ['الطلب الأول', 'طلب استشارة', 'الاشتراك السنوي', 'شراء متكرر', 'استفسار عن الترقية'],
  fr: ['Première commande', 'Demande de consultation', 'Abonnement annuel', 'Achat répété', 'Demande de mise à niveau'],
  tr: ['İlk sipariş', 'Danışmanlık talebi', 'Yıllık plan', 'Tekrar satın alma', 'Yükseltme talebi'],
}

const STAGES = ['lead', 'qualified', 'customer', 'repeat', 'vip', 'lead'] as const

/** Pure: the sample rows for a language (unit-tested). */
export function sampleRows(lang: PackLang, seed = 0) {
  const people = PEOPLE[lang].map((name, i) => ({
    name: `${name} ${SUFFIX[lang]}`,
    phone: `${SAMPLE_PHONE_PREFIX}${String(100000000 + ((seed + i * 7919) % 900000000)).padStart(9, '0')}`,
    lifecycle_stage: STAGES[i],
  }))
  const deals = DEALS[lang].map((title, i) => ({ title: `${title} ${SUFFIX[lang]}`, contact: i, value: [250, 900, 1200, 400, 3000][i], stageIndex: i, status: i === 2 ? 'won' : 'open' }))
  return { people, deals }
}

export interface SampleCounts { contacts: number; deals: number }

export async function sampleCounts(db: DB, ownerId: string): Promise<SampleCounts> {
  const [c, d] = await Promise.all([
    db.from('contacts').select('id', { count: 'exact', head: true }).eq('user_id', ownerId).eq('is_sample', true),
    db.from('crm_deals').select('id', { count: 'exact', head: true }).eq('user_id', ownerId).eq('is_sample', true),
  ])
  if (c.error && !isMissingDbObject(c.error)) throw c.error
  if (d.error && !isMissingDbObject(d.error)) throw d.error
  return { contacts: c.count || 0, deals: d.count || 0 }
}

/** Creates the sample set once (no-op when sample data already exists). */
export async function createSampleData(ownerId: string, lang: PackLang): Promise<SampleCounts> {
  const db = supabaseAdmin()
  const existing = await sampleCounts(db, ownerId)
  if (existing.contacts || existing.deals) return existing
  const { people, deals } = sampleRows(lang, parseInt(ownerId.replace(/\D/g, '').slice(0, 6) || '0', 10))
  const ins = await db.from('contacts').insert(people.map(p => ({
    user_id: ownerId, phone: p.phone, name: p.name, tags: ['sample'], opted_out: true, is_sample: true,
    lifecycle_stage: p.lifecycle_stage, source: 'manual', source_detail: { sample: true },
  }))).select('id, phone')
  if (ins.error) throw ins.error
  const byPhone = new Map((ins.data || []).map(r => [r.phone as string, r.id as string]))
  const contactIds = people.map(p => byPhone.get(p.phone) || null)

  // Deals go into the default pipeline (seeded if the account has none).
  const pipelines = await listPipelines(ownerId)
  const pipe = pipelines.find(p => p.is_default) || pipelines[0]
  const stages = pipe?.stages || []
  if (pipe && stages.length) {
    const now = new Date().toISOString()
    const rows = deals.map((d, i) => {
      const stage = d.status === 'won' ? stages[stages.length - 1] : stages[Math.min(d.stageIndex, Math.max(0, stages.length - 2))]
      return {
        user_id: ownerId, pipeline_id: pipe.id, stage_id: stage.id, title: d.title.slice(0, 200), value: d.value,
        currency: pipe.currency || 'USD', contact_id: contactIds[d.contact], status: d.status, source: 'manual',
        position: positionBetween(null, null) + i, is_sample: true, closed_at: d.status === 'won' ? now : null,
      }
    })
    const r = await db.from('crm_deals').insert(rows)
    if (r.error) throw r.error
  }
  return sampleCounts(db, ownerId)
}

/** Removes every sample contact and deal of the account (their notes / tasks cascade or detach). */
export async function removeSampleData(ownerId: string): Promise<SampleCounts> {
  const db = supabaseAdmin()
  const before = await sampleCounts(db, ownerId)
  const d = await db.from('crm_deals').delete().eq('user_id', ownerId).eq('is_sample', true)
  if (d.error && !isMissingDbObject(d.error)) throw d.error
  const c = await db.from('contacts').delete().eq('user_id', ownerId).eq('is_sample', true)
  if (c.error && !isMissingDbObject(c.error)) throw c.error
  return before
}
