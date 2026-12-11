// Messages between the content script, the service worker and the side panel.
import type { OpenChat } from './wa-selectors'

export type Msg =
  | { type: 'chat'; chat: OpenChat | null }
  | { type: 'get_chat' }
  | { type: 'insert'; text: string }

export const CHAT_KEY = (tabId: number) => `chat:${tabId}`
