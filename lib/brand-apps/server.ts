// White-label mobile app (#124) — server side: plan gate, rows, events, assets,
// the build hand-off to GitHub Actions.
import { timingSafeEqual } from 'crypto'
import type { NextApiRequest, NextApiResponse } from 'next'
import { supabaseAdmin } from '../supabase'
import { getUserPlanOrThrow } from '../middleware'
import { isMissingDbObject } from '../db-compat'
import { signedCrmUrl } from '../crm-support/crm-storage'

type Db = ReturnType<typeof supabaseAdmin>

export async function brandAppGate(userId: string): Promise<{ allowed: boolean; max: number; reseller: boolean }> {
  const plan = await getUserPlanOrThrow(userId)
  return { allowed: plan?.allow_branded_app === true, max: Number(plan?.max_branded_apps ?? 0), reseller: plan?.allow_reseller === true }
}

export const planError = (feature: string) => ({ error: 'Your plan does not include this feature', code: 'plan_feature_required', feature })

export async function addBrandEvent(db: Db, e: { request_id: string; user_id: string; kind: 'status' | 'note' | 'build'; status?: string | null; note?: string | null; internal?: boolean; actor: 'customer' | 'admin' | 'system'; actor_id?: string | null }) {
  const { error } = await db.from('brand_app_events').insert({ ...e, internal: !!e.internal })
  if (error) console.error('[brand-apps] event insert failed:', error.message)
}

/** Row → API shape with short-lived preview URLs for the icon / splash. */
export async function withAssetUrls(row: Record<string, unknown>) {
  const [icon_url, splash_url] = await Promise.all([
    row.icon_path ? signedCrmUrl(String(row.icon_path), 600) : null,
    row.splash_path ? signedCrmUrl(String(row.splash_path), 600) : null,
  ])
  return { ...row, icon_url, splash_url }
}

// ── Build hand-off (.github/workflows/mobile-brand-build.yml) ────────────────
// Platform env vars (Netlify): BRAND_BUILD_GITHUB_TOKEN (fine-grained token, Actions: write on the repo),
// BRAND_BUILD_REPO (default WEBEK-LTD/my-wabek), BRAND_BUILD_REF (default main),
// BRAND_BUILD_SECRET (shared with the workflow as the BRAND_BUILD_SECRET repository secret).
export const BUILD_WORKFLOW = 'mobile-brand-build.yml'

export function buildConfigured(): { dispatch: boolean; secret: boolean } {
  return { dispatch: !!process.env.BRAND_BUILD_GITHUB_TOKEN, secret: !!process.env.BRAND_BUILD_SECRET }
}

export async function dispatchBuild(input: { brandId: string; platform: 'both' | 'android' | 'ios'; upload: boolean }, fetchImpl: typeof fetch = fetch): Promise<{ ok: true; actionsUrl: string } | { ok: false; status: number; message: string }> {
  const token = process.env.BRAND_BUILD_GITHUB_TOKEN
  if (!token) return { ok: false, status: 503, message: 'BRAND_BUILD_GITHUB_TOKEN is not set' }
  const repo = process.env.BRAND_BUILD_REPO || 'WEBEK-LTD/my-wabek'
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return { ok: false, status: 500, message: 'BRAND_BUILD_REPO is invalid' }
  const r = await fetchImpl(`https://api.github.com/repos/${repo}/actions/workflows/${BUILD_WORKFLOW}/dispatches`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json' },
    body: JSON.stringify({ ref: process.env.BRAND_BUILD_REF || 'main', inputs: { brand_id: input.brandId, platform: input.platform, upload: String(input.upload) } }),
  })
  if (r.status === 204) return { ok: true, actionsUrl: `https://github.com/${repo}/actions/workflows/${BUILD_WORKFLOW}` }
  let message = `GitHub answered ${r.status}`
  try { const j = await r.json(); if (j?.message) message += `: ${String(j.message).slice(0, 200)}` } catch { /* no body */ }
  return { ok: false, status: r.status, message }
}

/** The workflow's shared secret (Authorization: Bearer …), compared in constant time. */
export function buildSecretOk(req: NextApiRequest): boolean {
  const secret = process.env.BRAND_BUILD_SECRET || ''
  const got = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  if (secret.length < 24 || !got) return false
  const a = Buffer.from(secret), b = Buffer.from(got)
  return a.length === b.length && timingSafeEqual(a, b)
}

export function dbError(res: NextApiResponse, e: unknown, where: string) {
  if (isMissingDbObject(e)) return res.status(503).json({ error: 'Not available yet (database migration 320 pending).', code: 'not_migrated' })
  const err = e as { code?: string; message?: string }
  if (err?.code === '23505') return res.status(409).json({ error: 'This bundle id / package name is already used by another app', code: 'id_taken' })
  console.error(`[brand-apps] ${where}:`, err?.message || e)
  return res.status(500).json({ error: 'Something went wrong. Please try again.', code: 'server_error' })
}
