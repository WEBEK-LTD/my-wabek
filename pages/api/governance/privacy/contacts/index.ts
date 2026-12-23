import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { govFail, requireGov } from '@/lib/governance/server'

// GET /api/governance/privacy/contacts?q=<name, phone or e-mail> → { contacts: [{ id, name, phone, opted_out, created_at }] } (≤ 20)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireGov(req, res, { feature: 'allow_privacy_center', methods: ['GET'] })
  if (!c) return
  const raw = String(req.query.q || '').trim().slice(0, 80)
  if (raw.length < 2) return res.status(200).json({ contacts: [] })
  const digits = raw.replace(/\D/g, '')
  const safe = raw.replace(/[%_,()*\\]/g, ' ').trim()
  try {
    let q = supabaseAdmin().from('contacts').select('id, name, phone, opted_out, created_at').eq('user_id', c.ownerId)
    q = raw.includes('@') ? q.ilike('email', `%${raw.replace(/[%,()*\\]/g, '')}%`) : digits.length >= 4 ? q.ilike('phone', `%${digits}%`) : q.ilike('name', `%${safe}%`)
    const { data, error } = await q.order('created_at', { ascending: false }).limit(20)
    if (error) return govFail(res, 'privacy.contacts', error)
    return res.status(200).json({ contacts: data || [] })
  } catch (e) {
    return govFail(res, 'privacy.contacts', e)
  }
}
