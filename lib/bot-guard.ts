// Guards shared by the bot engines (automation, chatbot, AI). Server-side only.
import { supabaseAdmin } from './supabase'
import { checkPlanFeature } from './middleware'

export type BotSource = 'automation' | 'chatbot' | 'ai_assistant'
export type BotPlanFeature = 'allow_automation' | 'allow_chatbot' | 'allow_ai'

/**
 * Plan-feature check memoised for one inbound message / one job, so the
 * engines can each ask without repeating the users + plans queries.
 */
export type PlanCheck = (userId: string, feature: BotPlanFeature) => Promise<boolean>

export function createPlanCheck(): PlanCheck {
  const cache = new Map<string, Promise<boolean>>()
  return (userId, feature) => {
    const key = `${userId}:${feature}`
    let hit = cache.get(key)
    if (!hit) {
      hit = isPlatformAdminUser(userId).then(admin => admin || checkPlanFeature(userId, feature))
      cache.set(key, hit)
    }
    return hit
  }
}

async function isPlatformAdminUser(userId: string): Promise<boolean> {
  try {
    const { data } = await supabaseAdmin().from('users').select('role').eq('id', userId).maybeSingle()
    return data?.role === 'admin'
  } catch {
    return false
  }
}

// ── Anti ping-pong ────────────────────────────────────────────────────────────
// At most N automated replies of one kind per contact (and number) in a
// 10-minute window. Stops two bots (or an auto-responder) from replying to
// each other forever. Automation keeps its original 5; a chatbot step can send
// up to ~3 messages (message + question/buttons) per inbound message, and a
// real customer chatting with the AI sends several messages in a row, so their
// caps are expressed in the same window but sized for a normal conversation.
export const BOT_LOOP_WINDOW_MS = 10 * 60 * 1000
export const BOT_LOOP_MAX: Record<BotSource, number> = {
  automation: 5,
  chatbot: 15,
  ai_assistant: 10,
}

export async function botRepliesRateLimited(
  userId: string,
  instanceId: string,
  contactId: string | null | undefined,
  source: BotSource,
  /** 'channel_account_id' when `instanceId` is a channel account (lib/channels/bot-target). */
  scope: 'instance_id' | 'channel_account_id' = 'instance_id'
): Promise<boolean> {
  if (!contactId) return false
  try {
    const since = new Date(Date.now() - BOT_LOOP_WINDOW_MS).toISOString()
    const { count, error } = await supabaseAdmin().from('messages')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq(scope, instanceId)
      .eq('contact_id', contactId)
      .eq('direction', 'outbound')
      .eq('meta->>source', source)
      .gte('created_at', since)
    if (error) return false
    const limited = (count ?? 0) >= BOT_LOOP_MAX[source]
    if (limited) console.warn(`[bots] ${source} loop guard hit user=${userId} contact=${contactId} (${count} replies in 10 min) — skipping`)
    return limited
  } catch {
    return false
  }
}

/** Contact id for a phone (exact, digits, +digits). */
export async function findContactId(userId: string, phone: string): Promise<string | null> {
  try {
    const digits = String(phone || '').replace(/[^0-9]/g, '')
    const variants = Array.from(new Set([phone, digits, digits ? `+${digits}` : ''].filter(Boolean)))
    const { data } = await supabaseAdmin().from('contacts').select('id').eq('user_id', userId).in('phone', variants).limit(1)
    return data?.[0]?.id || null
  } catch {
    return null
  }
}

/** WhatsApp Web (Baileys) instance? Both `wa_web` and the older `baileys` type. */
export function isWAWebInstance(instance: { instance_type?: unknown; type?: unknown } | null | undefined): boolean {
  const t = String(instance?.instance_type || instance?.type || '')
  return t === 'wa_web' || t === 'baileys'
}

/** Sleep that never outlives `deadline` (ms epoch). */
export function sleepUntil(ms: number, deadline?: number): Promise<void> {
  const wait = deadline ? Math.min(ms, Math.max(0, deadline - Date.now())) : ms
  return wait > 0 ? new Promise(r => setTimeout(r, wait)) : Promise.resolve()
}
