// Bridge between WABEK's CRM deals (lib/crm/deals.ts, crm/deals) and the
// connectors: a deal won in WABEK creates the sale order / invoice in each
// connected CRM / accounting system (onDealWon); a deal won in Zoho / Odoo is
// recorded as a won WABEK deal. Server-only.
import { supabaseAdmin } from '../supabase'
import type { CrmDeal } from '../crm/types'
import { onDealWon } from './engine'

/** Called by lib/crm/deals.ts updateDeal() when a deal's status becomes "won". Never throws. */
export async function crmDealWon(ownerId: string, deal: CrmDeal): Promise<void> {
  try {
    const db = supabaseAdmin()
    let contact: { externalId: string; name: string; phone: string; email?: string } | undefined
    if (deal.contact_id) {
      const { data: c } = await db.from('contacts').select('id, name, phone, email').eq('id', deal.contact_id).eq('user_id', ownerId).maybeSingle()
      if (c) contact = { externalId: c.id, name: c.name || '', phone: c.phone || '', email: c.email || undefined }
    }
    await onDealWon(ownerId, {
      externalId: deal.id, title: deal.title, won: true,
      amount: { amount: Number(deal.value) || 0, currency: deal.currency || 'SAR' },
      contact, closedAt: deal.closed_at || new Date().toISOString(),
    }, db, { excludeProvider: deal.source })
  } catch (e) {
    console.warn('[integrations] deal won bridge:', (e as Error)?.message)
  }
}
