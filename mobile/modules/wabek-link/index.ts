// The native half of two things that also have to work while the app is closed:
// answering a chat from its notification, and the WABEK app on the watch.
import { requireOptionalNativeModule } from 'expo'

/** Kept on the phone (Keychain / Keystore) and handed to a paired watch. */
export interface LinkSession {
  token: string
  api: string
  lang: 'en' | 'ar'
  /** Why a reply was not sent, by the `code` of POST /api/mobile/chats. */
  problems: Record<string, string>
}

const native = requireOptionalNativeModule<{ setSession(json: string): void; clearSession(): void }>('WabekLink')

export const linkAvailable = !!native
export const setLinkSession = (s: LinkSession | null) => (s ? native?.setSession(JSON.stringify(s)) : native?.clearSession())
