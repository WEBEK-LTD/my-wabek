// Knowledge base — request validation and the public (v1) API guard.
import type { NextApiRequest, NextApiResponse } from 'next'
import { handleCors, rateLimitAsync, rateLimitByKey, getUserPlan } from '../middleware'
import { authenticateApiKey, apiPlanAllowed, PLAN_NO_API_ERROR, MEMBER_FORBIDDEN_ERROR } from '../api-key-auth'
import { effectivePermissions, levelAllows } from '../team-permissions'
import { supabaseAdmin } from '../supabase'
import { slugify } from './kb-search'
import { PLAN_FEATURE_ERROR, isUuid, planAllows } from './server'

export const KB_LANGUAGES = ['en', 'ar', 'fr', 'tr'] as const
export type KbLanguage = (typeof KB_LANGUAGES)[number]
export const KB_BODY_MAX = 50_000

export interface ArticleInput {
  title?: string
  slug?: string
  body?: string
  language?: KbLanguage
  category_id?: string | null
  tags?: string[]
  status?: 'draft' | 'published'
  is_public?: boolean
  use_for_ai?: boolean
}

/** Validate a create/update body. `partial` = update (only given fields). */
export function parseArticle(raw: unknown, partial: boolean): { ok: true; value: ArticleInput } | { ok: false; error: string; field: string } {
  const b = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const v: ArticleInput = {}
  if (b.title !== undefined || !partial) {
    const t = typeof b.title === 'string' ? b.title.trim() : ''
    if (!t || t.length > 200) return { ok: false, error: 'Title is required (max 200 characters)', field: 'title' }
    v.title = t
  }
  if (b.slug !== undefined && b.slug !== null && b.slug !== '') {
    if (typeof b.slug !== 'string') return { ok: false, error: 'Invalid slug', field: 'slug' }
    const s = slugify(b.slug)
    if (!s) return { ok: false, error: 'Invalid slug', field: 'slug' }
    v.slug = s
  }
  if (b.body !== undefined) {
    if (typeof b.body !== 'string' || b.body.length > KB_BODY_MAX) return { ok: false, error: `Body must be text up to ${KB_BODY_MAX} characters`, field: 'body' }
    v.body = b.body
  }
  if (b.language !== undefined) {
    if (!(KB_LANGUAGES as readonly unknown[]).includes(b.language)) return { ok: false, error: 'Invalid language', field: 'language' }
    v.language = b.language as KbLanguage
  }
  if (b.category_id !== undefined) {
    if (b.category_id !== null && b.category_id !== '' && !isUuid(b.category_id)) return { ok: false, error: 'Invalid category', field: 'category_id' }
    v.category_id = b.category_id ? String(b.category_id) : null
  }
  if (b.tags !== undefined) {
    if (!Array.isArray(b.tags) || b.tags.some(t => typeof t !== 'string')) return { ok: false, error: 'Invalid tags', field: 'tags' }
    v.tags = Array.from(new Set((b.tags as string[]).map(t => t.trim().slice(0, 40)).filter(Boolean))).slice(0, 20)
  }
  if (b.status !== undefined) {
    if (b.status !== 'draft' && b.status !== 'published') return { ok: false, error: 'Invalid status', field: 'status' }
    v.status = b.status
  }
  for (const k of ['is_public', 'use_for_ai'] as const) {
    if (b[k] !== undefined) {
      if (typeof b[k] !== 'boolean') return { ok: false, error: `Invalid ${k}`, field: k }
      v[k] = b[k] as boolean
    }
  }
  return { ok: true, value: v }
}

/** Public help page slug: 3–40 chars, a–z 0–9 and dashes. */
export function parsePublicSlug(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim().toLowerCase()
  return /^[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$/.test(s) ? s : null
}

const ipLimiter = rateLimitAsync({ maxRequests: 300, windowMs: 60 * 1000 })

/**
 * Guard for /api/v1/kb/*: API key (or session) auth, per-key rate limit,
 * API plan access, the knowledge base plan flag and (session callers that
 * are team members) the support section's view level. Answers itself on failure.
 */
export async function v1KbAuth(req: NextApiRequest, res: NextApiResponse): Promise<string | null> {
  if (handleCors(req, res)) return null
  if (req.method !== 'GET') { res.status(405).json({ error: 'Method not allowed' }); return null }
  if (!(await ipLimiter(req, res))) return null
  const auth = await authenticateApiKey(req, { allowJwt: true, route: '/api/v1' })
  if (!auth) { res.status(401).json({ error: 'Invalid API key' }); return null }
  if (!(await rateLimitByKey(res, `v1:${auth.keyId || auth.userId}`, { maxRequests: 100, windowMs: 60 * 1000 }))) return null
  if (!(await apiPlanAllowed(auth))) { res.status(403).json(PLAN_NO_API_ERROR); return null }
  if (auth.via === 'jwt' && auth.actualUserId && auth.memberRole !== 'admin') {
    const perms = auth.memberPermissions || effectivePermissions(auth.memberRole || 'viewer', null)
    if (!levelAllows(perms.support, 'view')) { res.status(403).json({ ...MEMBER_FORBIDDEN_ERROR, role: auth.memberRole || 'viewer' }); return null }
  }
  const plan = await getUserPlan(auth.userId)
  if (!planAllows(plan, 'allow_knowledge_base')) { res.status(403).json(PLAN_FEATURE_ERROR('allow_knowledge_base')); return null }
  return auth.userId
}

/** A slug not used by another article of the account ("x", "x-2", "x-3"…). */
export async function uniqueSlug(ownerId: string, base: string, exceptId?: string): Promise<string> {
  const db = supabaseAdmin()
  const { data } = await db.from('kb_articles').select('id, slug').eq('user_id', ownerId).like('slug', `${base}%`).limit(200)
  const taken = new Set((data || []).filter(r => r.id !== exceptId).map(r => r.slug))
  if (!taken.has(base)) return base
  for (let i = 2; i < 500; i++) if (!taken.has(`${base}-${i}`)) return `${base}-${i}`
  return `${base}-${Date.now().toString(36)}`
}

