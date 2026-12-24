// Channel reply rules shared by the server and the inbox UI (no Node imports).
import type { Channel } from './types'

/** UTF-8 bytes of a text (written out: this also runs in browsers and on phones). */
function utf8Bytes(text: string): number {
  let n = 0
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c < 0x80) n += 1
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c < 0xdc00 && i + 1 < text.length) { n += 4; i++ }
    else n += 3
  }
  return n
}

/** Size of a text as the channel counts it: Instagram's limit is 1000 bytes (an Arabic letter takes two), the others count characters. */
export const textSize = (channel: Channel, text: string): number => (channel === 'instagram' ? utf8Bytes(text) : text.length)

/** The longest beginning of `text` that fits `max`, in whole characters. */
export function fitText(channel: Channel, text: string, max: number): string {
  if (textSize(channel, text) <= max) return text
  let size = 0, end = 0
  for (const ch of Array.from(text)) {
    size += textSize(channel, ch)
    if (size > max) break
    end += ch.length
  }
  return text.slice(0, end)
}

/** Telegram's limit for the text under a file. */
export const TELEGRAM_CAPTION_MAX = 1024

/** A file and its text go out as two messages: Instagram and Messenger have no captions, Telegram's are short. */
export const textApart = (channel: Channel, text: string): boolean =>
  !!text.trim() && (channel === 'instagram' || channel === 'messenger' || (channel === 'telegram' && text.trim().length > TELEGRAM_CAPTION_MAX))

/**
 * Meta's standard messaging window: 24 h after the customer's last message.
 * The HUMAN_AGENT tag lets a person reply up to 7 days after it (the app needs
 * the Human Agent permission). Older than that: no message can be sent.
 */
export function metaWindow(lastInboundAt: string | number | Date | null | undefined, now = Date.now()):
  { mode: 'standard' | 'human_agent' | 'closed'; msLeft: number } {
  if (!lastInboundAt) return { mode: 'closed', msLeft: 0 }
  const age = now - new Date(lastInboundAt).getTime()
  const DAY = 24 * 3600 * 1000
  if (age < DAY) return { mode: 'standard', msLeft: DAY - age }
  if (age < 7 * DAY) return { mode: 'human_agent', msLeft: 7 * DAY - age }
  return { mode: 'closed', msLeft: 0 }
}

/** GSM 03.38 basic + extension tables. */
const GSM_BASIC = '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà'
const GSM_EXT = '^{}\\[~]|€\f'

/** SMS parts a text needs (GSM-7: 160 / 153 per part; otherwise UCS-2: 70 / 67). */
export function smsSegments(text: string): { encoding: 'gsm7' | 'ucs2'; units: number; segments: number; perSegment: number } {
  let gsm = true, units = 0
  for (const ch of text) {
    if (GSM_BASIC.includes(ch)) units += 1
    else if (GSM_EXT.includes(ch)) units += 2
    else { gsm = false; break }
  }
  if (!gsm) {
    units = text.length // UTF-16 code units
    const segments = units === 0 ? 0 : units <= 70 ? 1 : Math.ceil(units / 67)
    return { encoding: 'ucs2', units, segments, perSegment: segments > 1 ? 67 : 70 }
  }
  const segments = units === 0 ? 0 : units <= 160 ? 1 : Math.ceil(units / 153)
  return { encoding: 'gsm7', units, segments, perSegment: segments > 1 ? 153 : 160 }
}

