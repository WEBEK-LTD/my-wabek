// Last selected inbox, per signed-in person (owner or team member). Server-only.
// Stored in inbox_preferences (migration 047). Before 047: the owner keeps
// using users.last_inbox_id; team members are remembered in the browser only
// (never written over the owner's choice).
import { supabaseAdmin } from './supabase'
import { isMissingDbObject } from './db-compat'

type Db = ReturnType<typeof supabaseAdmin>
type Who = { userId: string; actualUserId?: string }

export async function getLastInbox(db: Db, user: Who): Promise<string | null> {
  const personId = user.actualUserId || user.userId
  const { data, error } = await db.from('inbox_preferences').select('last_inbox_id').eq('user_id', personId).maybeSingle()
  if (!error) {
    if (data) return (data.last_inbox_id as string | null) || null
  } else if (!isMissingDbObject(error)) {
    console.error('[inbox-prefs] read failed:', error.message)
    return null
  }
  if (user.actualUserId) return null
  const { data: u } = await db.from('users').select('last_inbox_id').eq('id', user.userId).maybeSingle()
  return (u?.last_inbox_id as string | null) || null
}

export async function setLastInbox(db: Db, user: Who, inboxId: string | null): Promise<void> {
  const personId = user.actualUserId || user.userId
  const { error } = await db.from('inbox_preferences')
    .upsert({ user_id: personId, last_inbox_id: inboxId, updated_at: new Date().toISOString() }, { onConflict: 'user_id' })
  if (!error) return
  if (!isMissingDbObject(error)) { console.error('[inbox-prefs] save failed:', error.message); return }
  if (!user.actualUserId) await db.from('users').update({ last_inbox_id: inboxId }).eq('id', user.userId)
}
