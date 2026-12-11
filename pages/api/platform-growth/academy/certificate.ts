import type { NextApiRequest, NextApiResponse } from 'next'
import { allowMethods, fail } from '@/lib/platform-growth/http'
import { learnerGuard, academyFail } from '@/lib/platform-growth/academy/api'
import { certificateForPdf, claimCertificate, verifyUrl } from '@/lib/platform-growth/academy/server'
import { certLang, renderCertificatePdf } from '@/lib/platform-growth/academy/certificate'

// GET  /api/platform-growth/academy/certificate?lang=en — my certificate as PDF
// POST /api/platform-growth/academy/certificate          — issue it when I'm eligible
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!allowMethods(req, res, ['GET', 'POST'])) return
  const ctx = await learnerGuard(req, res)
  if (!ctx) return
  try {
    if (req.method === 'POST') return res.status(200).json({ certificate: await claimCertificate(ctx) })
    const c = await certificateForPdf(ctx.learnerId)
    if (!c) return fail(res, 404, 'no_certificate', 'No certificate has been issued yet')
    const pdf = await renderCertificatePdf({
      holderName: c.holder_name, company: c.company, serial: c.serial, issuedAt: c.issued_at, courses: c.courses,
      verifyUrl: verifyUrl(c.serial), lang: certLang(req.query.lang),
    })
    res.setHeader('Content-Type', 'application/pdf')
    res.setHeader('Content-Disposition', `attachment; filename="wabek-certificate-${c.serial}.pdf"`)
    res.setHeader('Cache-Control', 'private, no-store')
    return res.status(200).send(Buffer.from(pdf))
  } catch (e) { return academyFail(res, 'certificate', e) }
}
