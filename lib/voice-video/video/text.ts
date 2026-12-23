// Personalised video text (pure): placeholders, overlay spec, WhatsApp caption.
import { ctext, type Lang } from '../texts'
import { hexColor } from '../../hex-color'

export interface VideoVars { name?: string | null; offer?: string | null; business?: string | null; link?: string | null }

/** The name to greet somebody with: '' when the stored one holds no letter (empty, a phone number, "."). */
export const personName = (name: string | null | undefined): string => (/\p{L}/u.test(name || '') ? (name || '').trim() : '')

/** The text greets the customer by name. */
export const usesName = (...texts: (string | null | undefined)[]) => texts.some(s => /\{\{?\s*(name|first_name)\s*\}?\}/.test(s || ''))

/**
 * {{name}} / {{offer}} / {{business}} / {{link}} (also single-brace and Arabic-safe).
 * Without a name (and no fallback) its space and comma go too: "Hi {{name}}!" → "Hi!".
 */
export function fillVars(tpl: string, v: VideoVars, fallbackName = ''): string {
  if (!(v.name || '').trim() && !fallbackName) {
    tpl = String(tpl || '').replace(/^\s*\{\{?\s*(name|first_name)\s*\}?\}\s*[,\u060C!.:]?\s*/, '').replace(/\s*[,\u060C]?\s*\{\{?\s*(name|first_name)\s*\}?\}/g, '')
  }
  const map: Record<string, string> = {
    name: (v.name || '').trim() || fallbackName,
    first_name: ((v.name || '').trim().split(/\s+/)[0] || fallbackName),
    offer: (v.offer || '').trim(),
    business: (v.business || '').trim(),
    link: (v.link || '').trim(),
  }
  return String(tpl || '').replace(/\{\{?\s*(name|first_name|offer|business|link)\s*\}?\}/g, (_m, k: string) => map[k] ?? '')
    .replace(/[ \t]{2,}/g, ' ').trim()
}

/** Safe text for a video overlay or an avatar script: no control chars, bounded. */
export function cleanOverlayText(s: string, max = 80): string {
  return String(s || '').replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)
}

export const OVERLAY_POSITIONS = ['top', 'center', 'bottom'] as const
export type OverlayPosition = (typeof OVERLAY_POSITIONS)[number]
export interface Overlay {
  headline: string      // e.g. "Hi {{name}}!"
  subline: string       // e.g. "{{offer}}"
  position: OverlayPosition
  color: string         // #RRGGBB
  box: boolean          // dark translucent box behind the text
  size: number          // headline px at 1080 p width (subline = 60 %)
  start: number         // seconds
  end: number           // seconds (0 = until the end)
}

export const DEFAULT_OVERLAY: Overlay = { headline: 'Hi {{name}}!', subline: '{{offer}}', position: 'bottom', color: '#FFFFFF', box: true, size: 64, start: 0, end: 0 }

/** Longest texts of the overlay, in the form, the API and the video (there with the customer's name and offer filled in). */
export const HEADLINE_MAX = 120
export const SUBLINE_MAX = 160

const clampNum = (v: unknown, lo: number, hi: number, d: number) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d }

export function sanitizeOverlay(raw: unknown): Overlay {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const start = clampNum(r.start, 0, 600, 0)
  const end = clampNum(r.end, 0, 600, 0)
  return {
    headline: typeof r.headline === 'string' ? r.headline.slice(0, HEADLINE_MAX) : DEFAULT_OVERLAY.headline,
    subline: typeof r.subline === 'string' ? r.subline.slice(0, SUBLINE_MAX) : DEFAULT_OVERLAY.subline,
    position: (OVERLAY_POSITIONS as readonly string[]).includes(String(r.position)) ? (r.position as OverlayPosition) : 'bottom',
    color: hexColor(r.color)?.toUpperCase() || '#FFFFFF',
    box: r.box !== false,
    size: Math.round(clampNum(r.size, 24, 140, 64)),
    start,
    end: end > 0 && end <= start ? 0 : end,
  }
}

/** The render service cuts there too. */
const RENDERED_MAX = 240

/** The overlay with this customer's values (what the render service draws). */
export function renderedOverlay(o: Overlay, v: VideoVars) {
  return {
    ...o,
    headline: cleanOverlayText(fillVars(o.headline, v), RENDERED_MAX),
    subline: cleanOverlayText(fillVars(o.subline, v), RENDERED_MAX),
  }
}

/** WhatsApp caption: the template text + the landing link + the label (AI-generated videos are always labelled). */
export function videoCaption(lang: Lang, p: { template?: string | null; vars: VideoVars; link: string; aiGenerated: boolean }): string {
  const fallbackName = ctext(lang, 'there')
  const body = fillVars((p.template || '').trim() || ctext(lang, 'video_default_caption', { name: '{{name}}' }), { ...p.vars, link: p.link }, fallbackName)
  const parts = [body]
  if (!/\{\{?\s*link\s*\}?\}/.test(p.template || '')) parts.push(ctext(lang, 'video_watch', { link: p.link }))
  parts.push(ctext(lang, p.aiGenerated ? 'video_ai_label' : 'video_personal_label'))
  return parts.join('\n\n').slice(0, 1024)
}
