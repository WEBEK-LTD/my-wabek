// Which app installs get push notifications (public.mobile_push_tokens) once
// the sign-in they belong to ends or moves. Sending is lib/mobile-push.ts.
// Server-side only.
//
// A token names the session it was registered in (session_id, migration 400).
// Installs registered before that have none until the app starts again; they
// end with everything that signs the person out everywhere.
import { supabaseAdmin } from './supabase'
import { isMissingDbObject } from './db-compat'

type Installs =
  | { sessionIds: string[] }
  /** Every phone of one person, in their own account or somebody else's; `unlinked`: only those without a session. */
  | { personId: string; unlinked?: boolean }
  /** Every phone signed in to an account: owner, team and agencies. */
  | { accountId: string }

/** These installs get no more notifications (the app registers again when somebody signs in). Never throws. */
export async function forgetPushTokens(which: Installs): Promise<void> {
  try {
    const del = () => supabaseAdmin().from('mobile_push_tokens').delete()
    const calls = []
    if ('sessionIds' in which) {
      for (let i = 0; i < which.sessionIds.length; i += 100) calls.push(del().in('session_id', which.sessionIds.slice(i, i + 100)))
    } else if ('accountId' in which) {
      calls.push(del().eq('user_id', which.accountId))
    } else {
      // The owner's own phones have no actual_user_id.
      for (const q of [del().eq('actual_user_id', which.personId), del().eq('user_id', which.personId).is('actual_user_id', null)]) {
        calls.push(which.unlinked ? q.is('session_id', null) : q)
      }
    }
    for (const { error } of await Promise.all(calls)) {
      if (error && !isMissingDbObject(error)) console.error('[push-tokens] cleanup failed:', error.message)
    }
  } catch (e) {
    console.error('[push-tokens] cleanup failed:', e instanceof Error ? e.message : e)
  }
}

/** The person stays signed in under a new session (workspace switch): so do their notifications. Never throws. */
export async function movePushTokens(fromSession: string, toSession: string | null): Promise<void> {
  try {
    const { error } = await supabaseAdmin().from('mobile_push_tokens').update({ session_id: toSession }).eq('session_id', fromSession)
    if (error && !isMissingDbObject(error)) console.error('[push-tokens] move failed:', error.message)
  } catch (e) {
    console.error('[push-tokens] move failed:', e instanceof Error ? e.message : e)
  }
}
