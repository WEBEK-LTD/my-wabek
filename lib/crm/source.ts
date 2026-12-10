// Contact source (first touch): where a contact came from.
//
//   manual · import · campaign_link · ad · form · store · whatsapp · api · other
//
// Writers call recordContactSource() right after they create contacts. Only
// contacts without a source yet are changed (and migration 110's trigger keeps
// the first source even if a writer sets the column directly), so calling it
// for contacts that already existed is harmless. Never throws; a database
// without migration 110 is skipped silently.
//
// `detail` is free-form JSON shown on the profile, e.g.
//   { store: 'wix', order_id: '1042' } · { campaign_id, link_code }
//   { ad_id, ad_platform: 'meta', ctwa_clid } · { form: 'Website contact' }
import { isMissingDbObject, warnMissingOnce } from '@/lib/db-compat'
import { isContactSource, type ContactSource } from './core'

/* eslint-disable @typescript-eslint/no-explicit-any */
type DBLike = { from: (t: string) => any }

export async function recordContactSource(
  db: DBLike, ownerId: string, contactIds: Array<string | null | undefined>, source: ContactSource,
  detail?: Record<string, unknown> | null,
): Promise<void> {
  const ids = Array.from(new Set(contactIds.filter((x): x is string => typeof x === 'string' && !!x)))
  if (!ids.length || !isContactSource(source)) return
  try {
    for (let i = 0; i < ids.length; i += 200) {
      const { error } = await db.from('contacts')
        .update({ source, source_detail: detail && Object.keys(detail).length ? detail : null })
        .eq('user_id', ownerId).in('id', ids.slice(i, i + 200)).is('source', null)
      if (error) {
        if (isMissingDbObject(error)) { warnMissingOnce('contacts.source (migration 110)', error); return }
        console.error('[crm] source update failed:', error.message)
        return
      }
    }
  } catch (e) {
    console.error('[crm] source update error:', (e as Error).message)
  }
}
