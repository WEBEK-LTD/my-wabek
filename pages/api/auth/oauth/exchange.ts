import { NextApiRequest, NextApiResponse } from 'next'

// The implicit flow (#access_token posted here by the browser) is no longer
// accepted: such a token can't be tied to the browser that started the
// sign-in, so a link carrying someone else's token could sign a victim into
// the attacker's account (login CSRF). Sign-in now uses PKCE:
// /api/auth/oauth/<provider> → /auth/oauth-callback?code= → /api/auth/oauth/callback.
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  return res.status(410).json({ error: 'This sign-in method is no longer supported. Please start again.', code: 'oauth_state' })
}
