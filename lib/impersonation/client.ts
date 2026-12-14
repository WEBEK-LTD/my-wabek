// Browser helpers of admin "Log in as user" (support access).
import axios from 'axios'
import { MARKER_COOKIE } from './policy'

/** True while the browser holds a support session (the non-secret marker cookie). */
export function supportSessionMarked(): boolean {
  if (typeof document === 'undefined') return false
  try { return new RegExp(`(?:^|;\\s*)${MARKER_COOKIE}=`).test(document.cookie) } catch { return false }
}

let leaving: Promise<void> | null = null

/**
 * Ends the support session and goes back to the admin (or to the login page
 * when the admin's own session is gone). A full page load, so nothing of the
 * support session stays in memory.
 */
export function leaveSupportSession(): Promise<void> {
  if (leaving) return leaving
  leaving = (async () => {
    let to = '/admin/users'
    try {
      const { data } = await axios.post('/api/admin/impersonate/stop')
      if (typeof data?.redirect === 'string' && data.redirect.startsWith('/')) to = data.redirect
    } catch {
      to = `/auth/login?redirect=${encodeURIComponent('/admin/users')}`
    }
    window.location.assign(to)
  })()
  return leaving
}
