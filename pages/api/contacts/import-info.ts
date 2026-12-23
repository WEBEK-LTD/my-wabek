import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { requireMemberAccess } from '@/lib/auth'
import { accountCountryCode } from '@/lib/country-code'
import { knownFields } from '@/lib/crm/import-fields'

// GET /api/contacts/import-info → { country_code, fields: [{ key, label }] }
//   What an import form starts with: the account's country code for numbers without
//   one ('' = unknown) and the custom fields its contacts have.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireMemberAccess(req, res, 'contacts')
  if (!user) return
  const db = supabaseAdmin()
  try {
    const [country_code, fields] = await Promise.all([accountCountryCode(db, user.userId), knownFields(db, user.userId)])
    return res.status(200).json({ country_code, fields })
  } catch (e) {
    console.error('[contacts] import info:', (e as Error)?.message)
    return res.status(500).json({ error: 'Failed to load' })
  }
}
