// What this account's plan allows and what this team member may open.
// One fetch of /api/billing/plan-features (same answer the web nav uses) plus the
// member's section levels from /api/auth/me. Screens and hub cards use `can()` to
// hide what the plan or the member's role doesn't include; the server still
// enforces everything (lib/gate.ts handles a 403 that slips through).
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { api } from './api'
import { FEATURES_FILE, useAuth } from './auth'
import { readJson, writeJson } from './disk'
import { storeKey } from './field/queue'
import { useWhileFailing } from './useWhileFailing'

export type Level = 'none' | 'view' | 'edit'
type Features = Record<string, unknown>

interface FeaturesValue {
  /** The plan is known: the server's answer, or the last one kept on this phone. Until then nothing is shown as locked. */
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
  const [failed, setFailed] = useState(false)
  const key = storeKey(me)
  const keyRef = useRef(key)
  keyRef.current = key

  const load = useCallback(async () => {
    const mine = keyRef.current
    const r = await api<{ features?: Features }>('/api/billing/plan-features')
    if (!r.features) throw new Error('no features')
    if (keyRef.current !== mine) return
    setFeatures(r.features)
    setReady(true)
    setFailed(false)
    if (mine) writeJson(FEATURES_FILE, { key: mine, features: r.features })
  }, [])
  /** Offline or a passing error: what is known stays, and it is asked again until it works. */
  const refresh = useCallback(() => load().catch(() => setFailed(true)), [load])
  useWhileFailing(status === 'signedIn' && failed, load)

  // Another person or account: its own last known plan, never the one before.
  useEffect(() => {
    const kept = key ? readJson<{ key: string; features: Features } | null>(FEATURES_FILE, null) : null
    const known = kept && kept.key === key ? kept.features : null
    setFeatures(known || {})
    setReady(!!known)
  }, [key])

  useEffect(() => {
    if (status === 'signedIn') void refresh()
    if (status === 'signedOut') setFailed(false)
  }, [status, key, me?.plan_id, refresh])

  useEffect(() => {
    if (status !== 'signedIn') return
    const sub = AppState.addEventListener('change', s => { if (s === 'active') void refresh() })
    return () => sub.remove()
  }, [status, refresh])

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
