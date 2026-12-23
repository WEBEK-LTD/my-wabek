// Meta webhook fields for number health and cost (called from
// pages/api/whatsapp/webhook.ts with the parsed body). Never throws.
//
// Fields (WhatsApp Business Account object — must be subscribed in the Meta
// app's webhook settings):
//   phone_number_quality_update  value: { display_phone_number, event, current_limit, old_limit? }
//     event: FLAGGED | UNFLAGGED | DOWNGRADE | UPGRADE | ONBOARDING
//   account_update               value: { phone_number?, event, ban_info?, violation_info?, restriction_info? }
//   messages (statuses[].pricing) value.statuses[]: { id, recipient_id, status, pricing: { billable, pricing_model, category, type } }
import { supabaseAdmin } from '@/lib/supabase'
import { digitsOnly } from '../countries'
import { isBanned, isReinstated } from '../tiers'
import { applyCloudSnapshot, phoneLabel, type Instance } from './health'
import { recordStatusCosts } from './costs'
import { raiseAlert } from './alerts'

/** Newer payloads carry the limit as a number (verify against Meta's current webhook reference). */
function limitToTier(n: unknown): string | null {
  const v = Number(n)
  if (!Number.isFinite(v) || v <= 0) return null
  return v >= 1000 && v % 1000 === 0 ? `TIER_${v / 1000}K` : `TIER_${v}`
}

async function instancesFor(wabaId: string, phone?: string | null): Promise<Instance[]> {
  const db = supabaseAdmin()
  const { data } = await db.from('whatsapp_instances').select('*').eq('waba_id', wabaId).limit(50)
  let rows = (data || []) as Instance[]
  const d = digitsOnly(phone)
  if (d) {
    const match = rows.filter(r => { const p = digitsOnly(r.phone_number); return !!p && (p.endsWith(d) || d.endsWith(p)) })
    if (match.length) rows = match
    else return []
  }
  return rows
}

export async function handleNumberHealthWebhook(body: unknown): Promise<void> {
  try {
    const entries = ((body as any)?.entry || []) as any[]
    const statuses: Array<{ phoneNumberId?: string; messageId?: string; recipient?: string; status?: string; pricing?: any }> = []
    for (const e of entries) {
      const wabaId = String(e?.id || '')
      for (const change of (e?.changes || []) as any[]) {
        const v = change?.value || {}
        if (change?.field === 'phone_number_quality_update' && wabaId) {
          const event = String(v.event || '').toUpperCase()
          for (const inst of await instancesFor(wabaId, v.display_phone_number)) {
            await applyCloudSnapshot(inst, {
              messaging_limit_tier: v.current_limit || limitToTier(v.max_daily_conversations_per_business ?? v.max_daily_conversation_per_phone),
              ...(event === 'FLAGGED' ? { flagged: true, quality_rating: 'RED' } : {}),
              ...(event === 'UNFLAGGED' ? { flagged: false } : {}),
            }, 'webhook', event || 'QUALITY_UPDATE')
          }
        } else if (change?.field === 'account_update' && wabaId) {
          const event = String(v.event || '').toUpperCase()
          const banState = v.ban_info?.waba_ban_state
          const back = isReinstated(event, banState)
          const restriction = !back && (v.restriction_info || v.violation_info || v.ban_info)
            ? {
              event,
              violation_type: v.violation_info?.violation_type,
              restriction_type: Array.isArray(v.restriction_info) ? v.restriction_info.map((r: any) => r?.restriction_type).filter(Boolean).join(',') : undefined,
              expiration: Array.isArray(v.restriction_info) ? v.restriction_info[0]?.expiration : undefined,
              ban_state: banState,
              since: new Date().toISOString(),
            }
            : null
          const insts = await instancesFor(wabaId, v.phone_number)
          for (const inst of insts) {
            if (back) await applyCloudSnapshot(inst, { restriction: null, reinstated: true }, 'webhook', event)
            else if (restriction) await applyCloudSnapshot(inst, { restriction, ...(isBanned(banState) ? { number_status: 'BANNED' } : {}) }, 'webhook', event)
            else {
              await applyCloudSnapshot(inst, {}, 'webhook', event)
              if (['DISABLED_UPDATE', 'ACCOUNT_DELETED', 'PARTNER_REMOVED'].includes(event)) {
                await raiseAlert({ userId: inst.user_id, instanceId: inst.id, kind: 'account_event', vars: { phone: phoneLabel(inst), detail: event.toLowerCase().replace(/_/g, ' ') } })
              }
            }
          }
        } else if (change?.field === 'messages') {
          const pnid = v?.metadata?.phone_number_id
          for (const s of (v?.statuses || []) as any[]) {
            if (s?.pricing) statuses.push({ phoneNumberId: pnid, messageId: s.id, recipient: s.recipient_id, status: s.status, pricing: s.pricing })
          }
        }
      }
    }
    if (statuses.length) await recordStatusCosts(statuses)
  } catch (e) {
    console.error('[number-health] webhook handling failed:', (e as Error)?.message)
  }
}
