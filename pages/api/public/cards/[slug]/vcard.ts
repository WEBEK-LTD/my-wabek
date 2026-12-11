// GET /api/public/cards/:slug/vcard — "Save contact": the rep's vCard (counted as a save).
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { loadPublicCard, recordCardEvent } from '@/lib/field-team/cards'
import { buildVCard, vcardFilename } from '@/lib/field-team/core/vcard'

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(405).json({ error: 'Method not allowed' })
  const db = supabaseAdmin()
  const card = await loadPublicCard(db, String(req.query.slug || ''))
  if (!card) return res.status(404).json({ error: 'Not found' })
  const vcf = buildVCard({
    fullName: card.full_name, title: card.job_title, company: card.company, phone: card.phone, whatsapp: card.whatsapp, email: card.email,
    website: card.website, address: card.address, url: card.url, photoUrl: card.photo_url, socials: card.socials,
  })
  if (req.method === 'GET') await recordCardEvent(db, card, 'vcard', req.headers, req.socket?.remoteAddress)
  const file = vcardFilename(card.full_name)
  res.setHeader('Content-Type', 'text/vcard; charset=utf-8')
  res.setHeader('Content-Disposition', `attachment; filename="${file}"; filename*=UTF-8''${encodeURIComponent(card.full_name.slice(0, 60))}.vcf`)
  res.setHeader('Cache-Control', 'no-store')
  return res.status(200).send(vcf)
}
