import type { NextApiRequest, NextApiResponse } from 'next'
import { requireAdmin } from '@/lib/auth'
import { allowMethods } from '@/lib/platform-growth/http'
import { academyFail } from '@/lib/platform-growth/academy/api'
import { adminListCertificates } from '@/lib/platform-growth/academy/server'

// GET /api/admin/academy/certificates — issued certificates (latest 200)
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['GET'])) return
  const admin = await requireAdmin(req, res)
  if (!admin) return
  try {
    return res.status(200).json({ certificates: await adminListCertificates() })
  } catch (e) { return academyFail(res, 'admin certificates', e) }
}
