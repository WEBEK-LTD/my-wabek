import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { api, ApiError, loadToken, saveToken, setTokenListener, setUnauthorizedHandler } from './api'
import { registerReplyButton, syncLink } from './link'
import { useI18n } from '@/i18n'
import { getItem, KEYS } from './storage'
import { registerPush, unregisterPush } from './push'
import { readJson, removeFile, writeJson } from './disk'
import { closeStore, openStore } from './field/store'
import { storeKey } from './field/queue'
import { useWhileFailing } from './useWhileFailing'

export interface Me {
  id: string
  email: string
  name: string | null
  role: 'user' | 'admin' | string
  phone: string | null
  otp_mode: string | null
  avatar_url?: string | null
  sub_account_of?: string | null
  plan_id?: string | null
  trial_ends_at?: string | null
  plan_expires_at?: string | null
  /** false: signed up with Google / Facebook / a link and never chose a password. */
  has_password?: boolean
  is_team_member?: boolean
  team_role?: string | null
  member_role?: string | null
  member_permissions?: Record<string, 'none' | 'view' | 'edit'> | null
}

type Status = 'loading' | 'signedOut' | 'signedIn'

interface AuthValue {
  status: Status
  me: Me | null
  /** Signed out by the server, not by the person: the start screen says so. */
  ended: boolean
  isAdmin: boolean
  /** Store a token from login / verify / register and load the profile. */
  completeSignIn: (token: string) => Promise<void>
  refreshMe: () => Promise<void>
  /** Move to another account of this person: `run` makes the server change the session. */
  switchAccount: (run: () => Promise<unknown>) => Promise<void>
  /** `forget`: the account is gone, so work on this phone that was not sent goes too. */
  signOut: (opts?: { forget?: boolean }) => Promise<void>
}

const Ctx = createContext<AuthValue | null>(null)

const DAY = 24 * 60 * 60 * 1000
/** With a known profile the app opens after this long; a slow answer still arrives later. */
const START_WAIT = 4000
/** The last known profile and plan (lib/features.tsx), so the app also starts without signal. */
export const PROFILE_FILE = 'session-profile.json'
export const FEATURES_FILE = 'session-features.json'

async function fetchMe(): Promise<Me> {
  const data = await api<{ user?: Me } & Partial<Me>>('/api/auth/me')
  const u = (data.user || data) as Me
  return u
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<Status>('loading')
  const [me, setMe] = useState<Me | null>(null)
  const signingOut = useRef(false)
  const { lang } = useI18n()
  /** Started without network: notifications are registered when the app comes back to the front. */
  const pushPending = useRef(false)
  /** The profile on screen is the last known one, not the server's answer yet. */
  const [stale, setStale] = useState(false)
  /** The server ended the session (password changed, ended from another device, expired). */
  const [ended, setEnded] = useState(false)

  /** The session was there when the app started (no sign-in since). */
  const restored = useRef(false)

  const putMe = useCallback((u: Me) => {
    writeJson(PROFILE_FILE, u)
    openStore(storeKey(u), restored.current)
    setMe(u)
    setStale(false)
  }, [])

  const register = useCallback(() => registerPush().then(r => { pushPending.current = r === 'unavailable' }), [])

  const signOut = useCallback(async (opts: { forget?: boolean } = {}) => {
    if (signingOut.current) return
    signingOut.current = true
    restored.current = false
    try {
      closeStore(opts.forget)
      removeFile(PROFILE_FILE)
      removeFile(FEATURES_FILE)
      await unregisterPush()
    } catch {
      /* best effort */
    }
    await saveToken(null)
    setMe(null)
    setStale(false)
    setStatus('signedOut')
    signingOut.current = false
  }, [])

  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (!signingOut.current) setEnded(true)
      void signOut()
    })
    return () => setUnauthorizedHandler(null)
  }, [signOut])

  // Replies from a notification and the watch use this session, in this language.
  useEffect(() => {
    setTokenListener(() => void syncLink())
    return () => setTokenListener(null)
  }, [])
  useEffect(() => {
    void syncLink()
    void registerReplyButton(lang)
  }, [lang])

  /** Keep active users signed in: swap the token for a fresh one once a day. */
  const maybeRefreshToken = useCallback(async () => {
    const at = Number((await getItem(KEYS.tokenAt)) || 0)
    if (Date.now() - at < DAY) return
    try {
      const r = await api<{ token?: string }>('/api/mobile/session', { method: 'POST' })
      if (r.token) await saveToken(r.token)
    } catch {
      /* a 401 signs out through the handler; network errors are retried next time */
    }
  }, [])

  const refreshMe = useCallback(async () => {
    putMe(await fetchMe())
  }, [putMe])

  const switchAccount = useCallback(async (run: () => Promise<unknown>) => {
    // No sync while the session changes: visits of one account must not be sent to the other.
    openStore(null)
    try {
      await run()
    } catch (e) {
      if (me) openStore(storeKey(me))
      throw e
    }
    // From here on the old profile is wrong, also when the new one cannot be loaded yet.
    removeFile(PROFILE_FILE)
    removeFile(FEATURES_FILE)
    setStale(true)
    await refreshMe()
  }, [me, refreshMe])

  useEffect(() => {
    ;(async () => {
      const token = await loadToken()
      if (!token) {
        setStatus('signedOut')
        void unregisterPush()
        return
      }
      restored.current = true
      const known = readJson<Me | null>(PROFILE_FILE, null)
      /** Go on with the last known profile (or none); useWhileFailing loads it as soon as there is a connection. */
      const openWithKnown = () => {
        if (known) { openStore(storeKey(known), true); setMe(known) }
        pushPending.current = true
        setStale(true)
        setStatus('signedIn')
      }
      const load = (async () => {
        await maybeRefreshToken()
        return fetchMe()
      })()
      const answer = await Promise.race([
        load.then(u => ({ u }), (e: unknown) => ({ e })),
        ...(known ? [new Promise<null>(r => setTimeout(() => r(null), START_WAIT))] : []),
      ])
      if (answer && 'u' in answer) {
        putMe(answer.u)
        setStatus('signedIn')
        void register()
      } else if (answer && answer.e instanceof ApiError && (answer.e.status === 401 || answer.e.status === 403)) {
        await signOut()
      } else openWithKnown()
    })()
    // Once, when the app starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // No answer yet: again, until there is one or the session turns out to be over.
  useWhileFailing(status === 'signedIn' && stale, async () => {
    try {
      await refreshMe()
      if (pushPending.current) void register()
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) return void signOut()
      throw e
    }
  })

  useEffect(() => {
    const sub = AppState.addEventListener('change', s => {
      if (s !== 'active') return
      if (status === 'signedOut') void unregisterPush()
      if (status !== 'signedIn') return
      void maybeRefreshToken()
      if (pushPending.current) void register()
      if (!stale) void refreshMe().catch(() => { /* the known profile stays */ })
    })
    return () => sub.remove()
  }, [status, stale, maybeRefreshToken, refreshMe, register])

  const completeSignIn = useCallback(async (token: string) => {
    await saveToken(token)
    restored.current = false
    putMe(await fetchMe())
    setEnded(false)
    setStatus('signedIn')
    void register()
  }, [putMe, register])

  const value = useMemo<AuthValue>(
    () => ({ status, me, ended, isAdmin: me?.role === 'admin', completeSignIn, refreshMe, switchAccount, signOut }),
    [status, me, ended, completeSignIn, refreshMe, switchAccount, signOut],
  )
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useAuth(): AuthValue {
  const v = useContext(Ctx)
  if (!v) throw new Error('useAuth outside AuthProvider')
  return v
}
