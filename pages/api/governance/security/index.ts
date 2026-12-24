import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { bodyOf, govFail, requireGov } from '@/lib/governance/server'
import { loadGov, saveGov, publicSettings } from '@/lib/governance/settings'
import { MAX_ALLOWLIST_ENTRIES, ipAllowed, normalizeAllowlist } from '@/lib/governance/ip'
import { requestIp } from '@/lib/governance/guard'
import { auditChange } from '@/lib/governance/audit'

/**
 * GET /api/governance/security → { settings, current_ip, members: [{ id, name, email, role, two_factor }] }
 * PUT /api/governance/security { enforce_2fa_members?, ip_allowlist_enabled?, ip_allowlist?, ip_allowlist_api?, ip_owner_exempt? }
 * Owner / team admin; plan allow_login_security (Business).
 *
 * Lock-out protection: a change that would block the person saving it (their
 * current IP outside an enabled list, unless they are the owner and the owner
 * is exempt) is refused with 409 would_lock_out.
 */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireGov(req, res, { feature: 'allow_login_security', adminOnly: true, methods: ['GET', 'PUT'] })
  if (!c) return
  const ip = requestIp(req)
  try {
    if (req.method === 'PUT') {
      const b = bodyOf(req)
      const patch: Record<string, unknown> = {}
      for (const k of ['enforce_2fa_members', 'ip_allowlist_enabled', 'ip_allowlist_api', 'ip_owner_exempt'] as const) {
        if (b[k] === undefined) continue
        if (typeof b[k] !== 'boolean') return res.status(400).json({ error: `${k} must be true/false` })
        patch[k] = b[k]
      }
      if (b.ip_allowlist !== undefined) {
        const n = normalizeAllowlist(b.ip_allowlist)
        if (!n.ok && n.tooMany) return res.status(400).json({ error: `You can add up to ${MAX_ALLOWLIST_ENTRIES} addresses.`, code: 'too_many_ips', invalid: String(MAX_ALLOWLIST_ENTRIES) })
        if (!n.ok) return res.status(400).json({ error: `Invalid IP address or range: ${n.invalid}`, code: 'invalid_ip', invalid: n.invalid })
        patch.ip_allowlist = n.list
      }
      if (!Object.keys(patch).length) return res.status(400).json({ error: 'Nothing to update' })
      const before = (await loadGov(c.ownerId, { fresh: true })).raw
      const next = { ...before, ...patch } as typeof before
      if (next.ip_allowlist_enabled && !ipAllowed(next, ip, { isOwner: !c.user.actualUserId })) {
        return res.status(409).json({ error: 'This would block your own access. Add your current IP address first.', code: 'would_lock_out', current_ip: ip })
      }
      const saved = await saveGov(c.ownerId, patch)
      await auditChange(req, c.user, 'security', 'login_security', before as unknown as Record<string, unknown>, patch, { summary: 'login security' })
      return res.status(200).json({ settings: publicSettings(saved), current_ip: ip })
    }
    const db = supabaseAdmin()
    const { raw } = await loadGov(c.ownerId, { fresh: true })
    const { data: members } = await db.from('team_members').select('user_id, name, email, role').eq('owner_id', c.ownerId).eq('status', 'active').not('user_id', 'is', null).limit(500)
    const ids = (members || []).map(m => m.user_id as string)
    const { data: users } = ids.length ? await db.from('users').select('id, otp_mode').in('id', ids) : { data: [] }
    const otp = new Map(((users || []) as { id: string; otp_mode: string | null }[]).map(u => [u.id, u.otp_mode]))
    return res.status(200).json({
      settings: publicSettings(raw),
      current_ip: ip,
      is_owner: !c.user.actualUserId,
      members: (members || []).map(m => ({ id: m.user_id, name: m.name || m.email, email: m.email, role: m.role, two_factor: ['always', 'new_device'].includes(String(otp.get(m.user_id as string) || '')) })),
    })
  } catch (e) {
    return govFail(res, 'security', e)
  }
}
