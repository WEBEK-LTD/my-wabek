// Inbox list enrichment for channel conversations (pages/api/inbox). Server-side only.
import type { supabaseAdmin } from '@/lib/supabase'

type Db = ReturnType<typeof supabaseAdmin>
interface ConvLike { contact_id: string | null; channel_account_id?: string | null }

/**
 * For the listed channel conversations: the connected account (name, channel)
 * and the customer's identity on it (display name, @username). Returns a
 * per-conversation picker; never throws (an older database just gets nothing).
 */
export async function channelEnrichment(db: Db, ownerId: string, rows: ConvLike[]) {
  const accIds = Array.from(new Set(rows.map(r => r.channel_account_id).filter((x): x is string => !!x)))
  const empty = () => ({})
  if (!accIds.length) return empty
  try {
    const contactIds = Array.from(new Set(rows.filter(r => r.channel_account_id && r.contact_id).map(r => r.contact_id as string)))
    const [{ data: accs }, { data: idents }] = await Promise.all([
      db.from('channel_accounts').select('id, channel, name, status').eq('user_id', ownerId).in('id', accIds),
      db.from('channel_identities').select('contact_id, channel_account_id, display_name, username, external_id').eq('user_id', ownerId).in('channel_account_id', accIds).in('contact_id', contactIds.length ? contactIds : ['00000000-0000-0000-0000-000000000000']),
    ])
    const accMap = new Map((accs || []).map(a => [a.id as string, a]))
    const identMap = new Map((idents || []).map(i => [`${i.channel_account_id}:${i.contact_id}`, i]))
    return (conv: ConvLike) => {
      const acc = accMap.get(conv.channel_account_id as string)
      const ident = identMap.get(`${conv.channel_account_id}:${conv.contact_id}`)
      return {
        channel_account: acc ? { id: acc.id, channel: acc.channel, name: acc.name, status: acc.status } : null,
        channel_identity: ident ? { display_name: ident.display_name, username: ident.username, external_id: ident.external_id } : null,
      }
    }
  } catch (e) {
    console.error('[channels/inbox] enrichment failed:', (e as Error)?.message)
    return empty
  }
}
