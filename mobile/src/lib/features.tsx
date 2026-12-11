// What this account's plan allows and what this team member may open.
// One fetch of /api/billing/plan-features (same answer the web nav uses) plus the
// member's section levels from /api/auth/me. Screens and hub cards use `can()` to
// hide what the plan or the member's role doesn't include; the server still
// enforces everything (lib/gate.ts handles a 403 that slips through).
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { api } from './api'
import { useAuth } from './auth'

export type Level = 'none' | 'view' | 'edit'
type Features = Record<string, unknown>

interface FeaturesValue {
  ready: boolean
  features: Features
  /** true when the plan has a feature flag (allow_*) — any of them when given a list. */
  hasFeature: (key: string | string[]) => boolean
  /** Numeric plan limit (max_*); -1 = unlimited, null = not in the plan answer. */
  limit: (key: string) => number | null
  /** true when the member may `need` in a permission group (owners and team admins always may). */
  allowed: (group: string, need?: 'view' | 'edit') => boolean
  /** Plan feature(s) AND member permission together — what a menu entry should check. */
  can: (opts: { feature?: string | string[]; perm?: string; need?: 'view' | 'edit' }) => boolean
  refresh: () => Promise<void>
}

const Ctx = createContext<FeaturesValue | null>(null)

export function FeaturesProvider({ children }: { children: React.ReactNode }) {
  const { status, me } = useAuth()
  const [features, setFeatures] = useState<Features>({})
  const [ready, setReady] = useState(false)

  const refresh = useCallback(async () => {
    try {
      const r = await api<{ features?: Features }>('/api/billing/plan-features')
      setFeatures(r.features || {})
    } catch {
      /* offline / transient: keep what we had; the server still gates every call */
    } finally {
      setReady(true)
    }
  }, [])

  useEffect(() => {
    if (status === 'signedIn') void refresh()
    if (status === 'signedOut') { setFeatures({}); setReady(false) }
  }, [status, me?.plan_id, refresh])

  const value = useMemo<FeaturesValue>(() => {
    const m = me as unknown as { sub_account_of?: string | null; member_role?: string | null; member_permissions?: Record<string, Level> | null } | null
    const isMember = !!m?.sub_account_of
    const role = m?.member_role
    const perms = m?.member_permissions || null
    const hasFeature = (key: string | string[]) => (Array.isArray(key) ? key : [key]).some(k => features[k] === true)
    const limit = (key: string) => { const v = Number(features[key]); return key in features && Number.isFinite(v) ? v : null }
    const allowed = (group: string, need: 'view' | 'edit' = 'view') => {
      if (!isMember || role === 'admin') return true
      // Members without stored levels: the server's legacy map decides; show the entry and let the API answer.
      if (!perms) return true
      const have = perms[group]
      if (have === undefined) return true
      return need === 'view' ? have === 'view' || have === 'edit' : have === 'edit'
    }
    const can = (o: { feature?: string | string[]; perm?: string; need?: 'view' | 'edit' }) =>
      (!o.feature || !ready || hasFeature(o.feature)) && (!o.perm || allowed(o.perm, o.need))
    return { ready, features, hasFeature, limit, allowed, can, refresh }
  }, [features, ready, me, refresh])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useFeatures(): FeaturesValue {
  const v = useContext(Ctx)
  if (!v) throw new Error('useFeatures outside FeaturesProvider')
  return v
}
