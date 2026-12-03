import { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { handleAccountDeletion } from '@/lib/account-deletion'

// POST /api/settings/delete-account {password, confirm: "DELETE"}
// Settings → Security → Delete account (same logic as the mobile app's
// /api/mobile/delete-account, see lib/account-deletion.ts).
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireAuth(req, res)
  if (!user) return
  return handleAccountDeletion(req, res, user, 'web')
}
