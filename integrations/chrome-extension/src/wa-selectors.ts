// EVERY read of WhatsApp Web's page lives in this module.
//
// WhatsApp Web changes its markup without notice, so each value has an
// ordered list of fallbacks, and the parsing is pure (unit-tested in
// tests/extension-portal/wa-selectors.test.ts). Policy:
//   - read ONLY the open chat's display name and phone number;
//   - never read message texts, never scrape lists of chats or contacts;
//   - never send, click or automate anything. The single write (insertText)
//     puts text into the message box when the person clicks "Insert"; the
//     person reviews it and presses send themselves.
// When no number can be read (saved contact whose ids are private "@lid"
// ids), the side panel asks the person to type the number.

export interface OpenChat {
  /** Display name as shown in the chat header (may be a number). */
  name: string | null
  /** Digits only, or null when it cannot be read reliably. */
  phone: string | null
  /** Group chats are ignored by the panel. */
  isGroup: boolean
}

/** Conversation pane (the open chat). */
export const MAIN_PANE = ['#main', 'div[data-testid="conversation-panel-wrapper"]']
/** Chat header inside the pane. */
export const HEADER = ['header', 'div[data-testid="conversation-header"]']
/** Title (contact name or number) inside the header. */
export const HEADER_TITLE = [
  'span[data-testid="conversation-info-header-chat-title"]',
  'div[role="button"] span[dir="auto"][title]',
  'span[dir="auto"][title]',
  'span[dir="auto"]',
]
/** Elements of the open chat that carry the WhatsApp id ("false_9665…@c.us_…"). */
export const CHAT_ID_NODES = ['div[data-id]', '[data-id]']
/** The message box (contenteditable) of the open chat. */
export const COMPOSER = [
  'footer div[contenteditable="true"][role="textbox"]',
  'div[data-testid="conversation-compose-box-input"]',
  'footer div[contenteditable="true"]',
]

// ── Pure parsing ─────────────────────────────────────────────────────────────

/** "false_966501234567@c.us_3EB0…" → "966501234567"; groups / lid ids → null. */
export function phoneFromDataId(id: string | null | undefined): string | null {
  const m = /^(?:true|false)_(\d{8,15})@c\.us(?:_|$)/.exec(String(id || ''))
  return m ? m[1] : null
}

export function isGroupDataId(id: string | null | undefined): boolean {
  return /@g\.us/.test(String(id || ''))
}

/** A header title that is itself a number ("+966 50 123 4567") → digits; a name → null. */
export function phoneFromTitle(title: string | null | undefined): string | null {
  const t = String(title || '').replace(/[\u202A-\u202E\u200E\u200F]/g, '').trim()
  if (!/^\+?[\d\s().\-‪-‮‎‏]+$/.test(t)) return null
  let d = t.replace(/[^\d]/g, '')
  if (d.startsWith('00')) d = d.slice(2)
  return /^\d{8,15}$/.test(d) ? d : null
}

/** Combine what was read: the id wins, the title is the fallback. */
export function resolveChat(title: string | null, dataIds: (string | null)[]): OpenChat {
  const isGroup = dataIds.some(isGroupDataId)
  const fromId = dataIds.map(phoneFromDataId).find(Boolean) || null
  const name = title ? title.replace(/[‪-‮‎‏]/g, '').trim() || null : null
  return { name, phone: isGroup ? null : fromId || phoneFromTitle(title), isGroup }
}

// ── DOM access (fallback chains) ─────────────────────────────────────────────

export function first(root: ParentNode | null, selectors: string[]): Element | null {
  if (!root) return null
  for (const s of selectors) {
    const el = root.querySelector(s)
    if (el) return el
  }
  return null
}

/** Read the open chat (null when no chat is open). Reads at most 30 id attributes. */
export function readOpenChat(doc: Document = document): OpenChat | null {
  const pane = first(doc, MAIN_PANE)
  if (!pane) return null
  const header = first(pane, HEADER)
  const titleEl = first(header, HEADER_TITLE)
  const title = titleEl ? (titleEl.getAttribute('title') || titleEl.textContent || '').trim() : null
  const ids: string[] = []
  for (const s of CHAT_ID_NODES) {
    pane.querySelectorAll(s).forEach(el => { if (ids.length < 30) ids.push(el.getAttribute('data-id') || '') })
    if (ids.length) break
  }
  if (!title && !ids.length) return null
  return resolveChat(title, ids)
}

/**
 * Put `text` into the open chat's message box (at the cursor), WITHOUT sending.
 * Returns false when the box cannot be found (the panel then copies instead).
 */
export function insertText(text: string, doc: Document = document): boolean {
  const pane = first(doc, MAIN_PANE)
  const box = first(pane, COMPOSER) as HTMLElement | null
  if (!box) return false
  box.focus()
  // execCommand keeps WhatsApp Web's editor state in sync (a plain DOM write would not).
  const ok = doc.execCommand('insertText', false, text)
  if (!ok) {
    const data = new DataTransfer()
    data.setData('text/plain', text)
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }
  return true
}
