import { NextApiRequest, NextApiResponse } from 'next'
import { sendAdminPush } from '@/lib/mobile-push'
import { requireAuth } from '@/lib/auth'
import { supabaseAdmin } from '@/lib/supabase'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  // The account's support channel: every signed-in person of the account
  // (owner or any team member) may use it; tickets stay scoped to the owner.
  const user = await requireAuth(req, res)
  if (!user) return
  const db = supabaseAdmin()

  const { error: tableCheck } = await db.from('support_tickets').select('id').limit(1)
  if (tableCheck?.message?.includes('relation') || tableCheck?.message?.includes('schema cache')) {
    return res.status(503).json({ error: 'Run migration 012_support_tickets.sql first' })
  }

  if (req.method === 'GET') {
    const { ticket_id } = req.query
    if (typeof ticket_id !== 'string' || !ticket_id) return res.status(400).json({ error: 'ticket_id required', code: 'invalid_input' })
    const { data: ticket } = await db
      .from('support_tickets').select('id, status')
      .eq('id', ticket_id).eq('user_id', user.userId).maybeSingle()
    if (!ticket) return res.status(404).json({ error: 'Ticket not found', code: 'not_found' })

    // Get support messages
    const { data: msgs, error: msgsErr } = await db
      .from('support_messages')
      .select('*')
      .eq('ticket_id', ticket_id)
      .order('created_at')
    if (msgsErr) {
      console.error('[support/messages] list failed:', msgsErr.message)
      return res.status(500).json({ error: 'Could not load messages', code: 'load_failed' })
    }

    if (!msgs?.length) return res.status(200).json({ messages: [], status: ticket.status })

    // Enrich admin messages with real WA status from messages table
    const waIds = msgs.filter(m => m.wa_message_id).map(m => m.wa_message_id)
    let waStatusMap: Record<string, string> = {}

    if (waIds.length > 0) {
      const { data: waMessages } = await db
        .from('messages')
        .select('wa_message_id, status')
        .in('wa_message_id', waIds)

      waMessages?.forEach(m => {
        waStatusMap[m.wa_message_id] = m.status
      })
    }

    // Merge status into support_messages
    const enriched = msgs.map(m => ({
      ...m,
      wa_status: m.wa_message_id ? (waStatusMap[m.wa_message_id] || 'pending') : null,
    }))

    return res.status(200).json({ messages: enriched, status: ticket.status })
  }

  if (req.method === 'POST') {
    const { ticket_id, content } = req.body || {}
    if (!ticket_id || !content || typeof content !== 'string') return res.status(400).json({ error: 'ticket_id and content required', code: 'invalid_input' })
    if (content.length > 10000) return res.status(400).json({ error: 'Message too long', code: 'input_too_long' })
    const { data: ticket } = await db
      .from('support_tickets').select('id, ticket_number, status, users(name, email)')
      .eq('id', ticket_id).eq('user_id', user.userId).maybeSingle()
    if (!ticket) return res.status(404).json({ error: 'Ticket not found', code: 'not_found' })
    // A closed ticket stays closed: the customer opens a new one.
    if ((ticket as { status?: string }).status === 'closed') {
      return res.status(409).json({ error: 'This ticket is closed. Open a new ticket.', code: 'ticket_closed' })
    }

    const { data: msg, error } = await db.from('support_messages').insert({
      ticket_id, sender_type: 'user', sender_id: user.userId, content,
    }).select().single()
    if (error) {
      console.error('[support/messages] insert error:', error.message)
      return res.status(500).json({ error: 'Failed to send message', code: 'server_error' })
    }

    // A reply re-opens a pending / resolved ticket (never a closed one — refused above).
    const { error: stErr } = await db.from('support_tickets').update({
      status: 'open', updated_at: new Date().toISOString()
    }).eq('id', ticket_id).neq('status', 'closed')
    if (stErr) console.error('[support/messages] status update failed:', stErr.message)

    const who = (ticket as { users?: { name?: string; email?: string } | null }).users
    await sendAdminPush('support_reply', { number: String((ticket as { ticket_number?: number }).ticket_number ?? ''), from: who?.name || who?.email || 'Customer', preview: content.slice(0, 160) }, { ticket_id: String(ticket_id) })
    return res.status(200).json({ message: msg })
  }

  return res.status(405).end()
}
