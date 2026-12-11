// Affiliate link /a/<code>[?to=/pricing]: logs the click, keeps the first
// affiliate that brought this browser (signed `wabek_aff` cookie, set only when
// no valid one exists — first touch wins), then sends the visitor on to an
// allowed page of this site. Bots and link previews are not counted.
import type { GetServerSideProps } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { isBotClick } from '@/lib/link-safety'
import { landingPath } from '@/lib/platform-growth/affiliates/core'
import { getProgramSettings } from '@/lib/platform-growth/affiliates/settings'
import { deviceHash, findAffiliateByCode, ipHashOf, logClick, newAffCookie, readAffCookie } from '@/lib/platform-growth/affiliates/server'

export const getServerSideProps: GetServerSideProps = async ({ req, res, query }) => {
  const to = landingPath(query.to)
  const redirect = { redirect: { destination: to, permanent: false } }
  try {
    const settings = await getProgramSettings()
    if (!settings.enabled) return redirect
    const db = supabaseAdmin()
    const aff = await findAffiliateByCode(db, String(query.code || ''))
    if (!aff || aff.status !== 'approved') return redirect
    res.setHeader('Cache-Control', 'private, no-store')
    if (isBotClick(req.method, req.headers['user-agent'])) return redirect

    const cookies = (req as unknown as { cookies?: Partial<Record<string, string>> }).cookies
    let visitor = readAffCookie(cookies, settings.cookie_days)?.visitor || null
    if (!visitor) {
      const c = newAffCookie(aff.code, settings.cookie_days)
      if (c) {
        res.setHeader('Set-Cookie', c.header)
        visitor = c.value.split('.')[1]
      }
    }
    if (visitor) {
      await logClick(db, {
        affiliateId: aff.id, visitor, ipHash: ipHashOf(req as never), deviceHash: deviceHash(req.headers),
        path: to, referrer: String(req.headers.referer || ''),
      })
    }
  } catch (e) {
    console.error('[affiliates] link error:', (e as Error).message)
  }
  return redirect
}

export default function AffiliateLink() {
  return null
}
