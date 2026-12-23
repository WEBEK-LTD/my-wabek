// GET / PUT /api/crm/kb/settings — AI answers + public help page.
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '@/lib/supabase'
import { dbFail, getHelpdeskSettings, normalizeSettings, requireCrm, saveHelpdeskSettings, str, appBaseUrl } from '@/lib/crm-support/server'
import { parsePublicSlug } from '@/lib/crm-support/kb-api'
import { forgetKb } from '@/lib/crm-support/kb'

const RESERVED = new Set(['admin', 'api', 'dashboard', 'help', 'support', 'docs', 'login', 'www', 'wabek', 'waabek'])

function view(s: Awaited<ReturnType<typeof getHelpdeskSettings>>) {
  return {
    kb_ai_enabled: s.kb_ai_enabled,
    kb_public_enabled: s.kb_public_enabled,
    kb_public_slug: s.kb_public_slug,
    kb_public_title: s.kb_public_title,
    public_url: s.kb_public_slug ? `${appBaseUrl()}/help/${s.kb_public_slug}` : null,
  }
}

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const c = await requireCrm(req, res, 'allow_knowledge_base')
  if (!c) return

  if (req.method === 'GET') return res.status(200).json({ settings: view(await getHelpdeskSettings(c.ownerId)) })

  if (req.method === 'PUT') {
    const b = (req.body || {}) as Record<string, unknown>
    const patch: Record<string, unknown> = {}
    if (b.kb_ai_enabled !== undefined) {
      if (typeof b.kb_ai_enabled !== 'boolean') return res.status(400).json({ error: 'Invalid kb_ai_enabled' })
      patch.kb_ai_enabled = b.kb_ai_enabled
    }
    if (b.kb_public_enabled !== undefined) {
      if (typeof b.kb_public_enabled !== 'boolean') return res.status(400).json({ error: 'Invalid kb_public_enabled' })
      patch.kb_public_enabled = b.kb_public_enabled
    }
    if (b.kb_public_title !== undefined) patch.kb_public_title = str(b.kb_public_title, 120)
    if (b.kb_public_slug !== undefined && b.kb_public_slug !== null && b.kb_public_slug !== '') {
      const slug = parsePublicSlug(b.kb_public_slug)
      if (!slug || RESERVED.has(slug)) return res.status(400).json({ error: 'Use 3–40 lowercase letters, numbers or dashes', field: 'kb_public_slug', code: 'invalid_slug' })
      const { data: taken, error } = await supabaseAdmin().from('helpdesk_settings').select('user_id').ilike('kb_public_slug', slug).neq('user_id', c.ownerId).limit(1)
      if (error) return dbFail(res, 'kb-slug', error)
      if (taken?.length) return res.status(409).json({ error: 'This address is already taken', field: 'kb_public_slug', code: 'slug_taken' })
      patch.kb_public_slug = slug
    } else if (b.kb_public_slug !== undefined) patch.kb_public_slug = null
    // A public page needs an address; without one it can only be off.
    const current = await getHelpdeskSettings(c.ownerId)
    const next = { ...current, ...patch }
    if (next.kb_public_enabled && !next.kb_public_slug && (patch.kb_public_enabled !== undefined || patch.kb_public_slug !== undefined)) {
      return res.status(400).json({ error: 'Choose an address for the help page first', field: 'kb_public_slug', code: 'slug_required' })
    }
    const { data, error } = await saveHelpdeskSettings(c.ownerId, patch)
    if (error) {
      if ((error as { code?: string }).code === '23505') return res.status(409).json({ error: 'This address is already taken', field: 'kb_public_slug', code: 'slug_taken' })
      return dbFail(res, 'kb-settings', error)
    }
    forgetKb(c.ownerId)
    return res.status(200).json({ settings: view(normalizeSettings(data as Record<string, unknown> | null)) })
  }

  res.setHeader('Allow', 'GET, PUT')
  return res.status(405).json({ error: 'Method not allowed' })
}
