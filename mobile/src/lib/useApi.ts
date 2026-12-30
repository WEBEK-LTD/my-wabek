import { useCallback, useEffect, useRef, useState } from 'react'
import { useScreenFocus } from '@/lib/layout'
import { api, ApiError } from './api'
import { useI18n, type Key } from '@/i18n'
import { codeText, statusText } from '@/i18n/errors'

/** Loads `path` (re-runs when it changes), with pull-to-refresh and optional polling while focused. */
export function useApi<T>(
  path: string | null,
  opts: { query?: Record<string, string | number | undefined | null>; pollMs?: number } = {},
) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<ApiError | null>(null)
  const [loading, setLoading] = useState<boolean>(!!path)
  const [refreshing, setRefreshing] = useState(false)
  const key = path ? path + JSON.stringify(opts.query || {}) : ''
  const keyRef = useRef(key)
  keyRef.current = key

  const load = useCallback(
    async (mode: 'initial' | 'refresh' | 'silent' = 'initial') => {
      if (!path) return
      if (mode === 'initial') setLoading(true)
      if (mode === 'refresh') setRefreshing(true)
      const myKey = key
      try {
        const d = await api<T>(path, { query: opts.query })
        if (keyRef.current === myKey) {
          setData(d)
          setError(null)
        }
      } catch (e) {
        if (keyRef.current === myKey && mode !== 'silent') setError(e instanceof ApiError ? e : new ApiError(0, 'network'))
      } finally {
        if (keyRef.current === myKey) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  )

  useEffect(() => {
    void load('initial')
  }, [load])

  // Coming back to a screen (a customer was just edited, a chat read) asks again, quietly;
  // `pollMs` also asks again while the screen is in front.
  const focusedKey = useRef<string | null>(null)
  useScreenFocus(
    useCallback(() => {
      // Same request as last focus → this is a return to the screen (a new key already loads itself).
      if (focusedKey.current === key) void load('silent')
      focusedKey.current = key
      if (!opts.pollMs) return
      const id = setInterval(() => void load('silent'), opts.pollMs)
      return () => clearInterval(id)
    }, [load, key, opts.pollMs]),
  )

  return { data, setData, error, loading, refreshing, reload: () => load('initial'), refresh: () => load('refresh'), silentReload: () => load('silent') }
}

/** Human message for an API error, in the current language. */
export function useErrorText() {
  const { t, lang } = useI18n()
  return useCallback((e: unknown): string => {
    if (!(e instanceof ApiError)) return t('error_generic')
    if (e.status === 0) return t('error_network')
    if (e.status === 401) return t('error_session')
    // Texts of one screen first, then every other code of the server (i18n/errors.ts).
    const own = e.code ? OWN_TEXT[e.code] : undefined
    if (own) return t(own)
    // A refused message says why in `reason`; some answers carry the bare code as their text.
    const known = codeText(e.code, e.data, lang) || codeText(e.data.reason as string | undefined, e.data, lang)
      || (/^[a-z][a-z0-9_]+$/.test(e.message) ? codeText(e.message, e.data, lang) : null)
    if (known) return known
    if (e.status === 403 && e.data.upgrade_required === true) return codeText('plan_feature', e.data, lang)!
    // Server messages are English: show them as-is in English only.
    if (lang === 'en' && e.message && !/^HTTP \d+$/.test(e.message)) return e.message
    return statusText(e.status, lang) || t(e.status === 403 ? 'error_forbidden' : 'error_generic')
  }, [t, lang])
}

const OWN_TEXT: Record<string, Key> = {
  member_forbidden: 'error_forbidden', owner_only: 'error_forbidden',
  invalid_phone: 'err_invalid_phone', invalid_email: 'err_email', contact_exists: 'err_contact_exists',
  pairing_failed: 'err_pairing', WA_WEB_NOT_CONFIGURED: 'err_server_not_ready',
  wrong_password: 'err_wrong_password', password_too_short: 'err_password_short', password_weak: 'err_password_weak',
  review_gone: 'err_review_gone', invalid_links: 'err_invalid_links', no_subject: 'err_email_empty', no_content: 'err_email_empty',
  // Proof of delivery (app/courier/[id].tsx)
  otp_send_failed: 'courier_code_failed', otp_wrong: 'courier_code_wrong', otp_expired: 'courier_code_old', otp_locked: 'courier_code_old',
}
