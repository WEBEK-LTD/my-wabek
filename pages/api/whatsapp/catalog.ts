import { NextApiRequest, NextApiResponse } from 'next'
import { requireMemberAccess } from '@/lib/auth'
import { memberMayUseInstance } from '@/lib/inbox-access'
import { supabaseAdmin } from '@/lib/supabase'
import { GRAPH_BASE_URL, metaRecipient } from '@/lib/whatsapp'
import { checkSendAllowed } from '@/lib/wa-smart-send'
import { recipientOutOfScope, recordAccess } from '@/lib/governance/scope'
import { wellFormedFetch } from '@/lib/well-formed'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = await requireMemberAccess(req, res, 'inbox')
  if (!user) return
  const db = supabaseAdmin()

  if (req.method === 'POST') {
    const { instance_id, to, catalog_id, product_ids, header_text, body_text, footer_text } = req.body

    if (!instance_id || !to || typeof to !== 'string') return res.status(400).json({ error: 'instance_id and to required' })
    if (!catalog_id || !/^\d{1,30}$/.test(String(catalog_id))) return res.status(400).json({ error: 'valid catalog_id required' })
    if (product_ids !== undefined && (!Array.isArray(product_ids) || product_ids.length > 30)) {
      return res.status(400).json({ error: 'product_ids must be an array (max 30)' })
    }

    const { data: instance } = await db.from('whatsapp_instances')
      .select('phone_number_id, access_token')
      .eq('id', instance_id).eq('user_id', user.userId).eq('instance_type', 'cloud_api').single()

    if (!instance) return res.status(404).json({ error: 'Cloud API instance not found (catalog requires Cloud API)' })
    if (!(await memberMayUseInstance(db, user, instance_id))) return res.status(403).json({ error: 'You do not have access to this number', code: 'instance_forbidden' })
    if (await recipientOutOfScope(await recordAccess(user), { phone: to, instance_id })) return res.status(404).json({ error: 'Conversation not found', code: 'not_found' })

    const guard = await checkSendAllowed(user.userId, to)
    if (!guard.allowed) return res.status(403).json({ error: guard.error, code: guard.code })

    // Send interactive catalog message via Meta API
    const payload: Record<string, unknown> = {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      ...metaRecipient(to),
      type: 'interactive',
      interactive: {
        type: 'product_list',
        header: { type: 'text', text: header_text || 'Our Products' },
        body: { text: body_text || 'Check out our latest products' },
        footer: { text: footer_text || '' },
        action: {
          catalog_id,
          sections: [{
            title: 'Products',
            product_items: (product_ids || []).map((id: unknown) => ({ product_retailer_id: String(id) }))
          }]
        }
      }
    }

    const response = await wellFormedFetch(`${GRAPH_BASE_URL}/${instance.phone_number_id}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${instance.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })

    const data = await response.json()
    if (!response.ok) return res.status(400).json({ error: data.error?.message || 'Meta API error' })

    return res.status(200).json({ success: true, message_id: data.messages?.[0]?.id })
  }

  return res.status(405).json({ error: 'Method not allowed' })
}
