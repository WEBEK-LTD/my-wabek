// The release customers are told about: once in the dashboard (components/whats-new)
// and by email (Admin → Email broadcasts → "What's new" design, lib/whats-new/email.ts).
// A new release = a new id + date here and new texts in locales/dashboard/whats-new.ts.
// Pictures: public/brand/whats-new/ (made by scripts/whats-new-art.mjs).
export interface ReleaseItem {
  /** Texts: `<key>_t` and `<key>_d`; picture: /brand/whats-new/<key>.png. */
  key: 'logs' | 'reviews' | 'quotes' | 'look' | 'restore'
  href: string
}

export const RELEASE = {
  id: '2026-12',
  /** Accounts created after this moment never saw the old version: no notice for them. */
  since: '2026-12-24T00:00:00Z',
  /** The first one is shown large. */
  items: [
    { key: 'logs', href: '/dashboard/logs' },
    { key: 'reviews', href: '/dashboard/team' },
    { key: 'quotes', href: '/dashboard/quotes' },
    { key: 'look', href: '/dashboard/settings' },
    { key: 'restore', href: '/dashboard/backups' },
  ] as ReleaseItem[],
}

/** Shows the notice once to everyone who used WABEK before the release. */
export function shouldAnnounce(person: { created_at?: string | null; whats_new_seen?: string | null } | null | undefined): boolean {
  if (!person || person.whats_new_seen === RELEASE.id) return false
  const joined = Date.parse(person.created_at || '')
  return Number.isNaN(joined) || joined < Date.parse(RELEASE.since)
}
