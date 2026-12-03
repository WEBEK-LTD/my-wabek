import { NextApiRequest, NextApiResponse } from 'next'
import { requireAuth } from '@/lib/auth'
import { handleAccountDeletion } from '@/lib/account-deletion'

// POST /api/mobile/delete-account {password, confirm: "DELETE"}
// In-app account deletion (App Store 5.1.1(v) / Google Play). The owner
// confirms with their password; the account is suspended immediately, every
// session is revoked, app push tokens are removed and the admins are told to
// complete the deletion (subscription, data). Team members cannot delete the
// owner's account. Shared with the web Settings page: lib/account-deletion.ts.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  const user = await requireAuth(req, res)
  if (!user) return
  return handleAccountDeletion(req, res, user, 'mobile')
}
