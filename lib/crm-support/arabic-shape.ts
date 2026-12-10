// Right-to-left text for PDFs (pure).
//
// pdf-lib lays out a string with fontkit, which already shapes Arabic
// (contextual forms, lam-alef) and draws a string whose script is Arabic in
// right-to-left order — but it reverses the WHOLE string, Latin words and
// numbers included, and it does not mirror brackets. So a line is split
// into direction runs here, the runs are put in visual (left → right)
// order, and each run is drawn on its own: Arabic runs are passed in
// logical order with brackets pre-mirrored, Latin / number runs as they are.

const RTL_RE = /[֐-ࣿיִ-﷿ﹰ-﻿]/
const LTR_RE = /[A-Za-z0-9À-ɏͰ-ϿЀ-ӿ٠-٩۰-۹]/
const MIRROR: Record<string, string> = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '<': '>', '>': '<', '«': '»', '»': '«' }

export type Dir = 'ltr' | 'rtl'
export interface VisualRun { text: string; rtl: boolean }

/** Whether a text contains right-to-left letters. */
export const hasRtl = (s: string) => RTL_RE.test(s)

/** Base direction of a paragraph: the first strong letter decides. */
export function baseDirection(s: string, fallback: Dir = 'ltr'): Dir {
  for (const ch of s) {
    if (RTL_RE.test(ch)) return 'rtl'
    if (/[A-Za-zÀ-ɏͰ-ӿ]/.test(ch)) return 'ltr'
  }
  return fallback
}

const mirror = (s: string) => Array.from(s).map(ch => MIRROR[ch] || ch).join('')

/**
 * Runs of one line in visual order (left to right). Simplified bidi: strong
 * runs; neutrals (spaces, punctuation) take the direction of their
 * neighbours when both sides agree, else the paragraph direction.
 * An RTL run keeps its logical order (fontkit reverses it when drawing).
 */
export function visualRuns(line: string, base: Dir): VisualRun[] {
  type R = { dir: 'ltr' | 'rtl' | 'n'; text: string }
  const chars = Array.from(line)
  const dirs: R['dir'][] = chars.map((ch, i) =>
    RTL_RE.test(ch) ? 'rtl'
      : LTR_RE.test(ch) ? 'ltr'
        : (ch === '+' || ch === '-') && /[0-9]/.test(chars[i + 1] || '') ? 'ltr' // signed numbers / phone numbers
          : 'n')
  // Bracket pairs (simplified UBA rule N0): a pair takes the paragraph
  // direction when it encloses that direction, else the opposite direction
  // when it encloses it and the text before the pair has it too.
  const OPEN = '([{', CLOSE = ')]}'
  const stack: number[] = []
  for (let i = 0; i < chars.length; i++) {
    if (OPEN.includes(chars[i])) stack.push(i)
    else if (CLOSE.includes(chars[i])) {
      const o = stack.pop()
      if (o === undefined || OPEN.indexOf(chars[o]) !== CLOSE.indexOf(chars[i])) continue
      const inside = dirs.slice(o + 1, i)
      let d: R['dir'] = 'n'
      if (inside.includes(base)) d = base
      else {
        const opp = base === 'rtl' ? 'ltr' : 'rtl'
        if (inside.includes(opp)) {
          let before: R['dir'] = base
          for (let j = o - 1; j >= 0; j--) if (dirs[j] !== 'n') { before = dirs[j]; break }
          d = before === opp ? opp : base
        }
      }
      if (d !== 'n') { dirs[o] = d; dirs[i] = d }
    }
  }
  const runs: R[] = []
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]
    const dir = dirs[i]
    const last = runs[runs.length - 1]
    if (last && last.dir === dir) last.text += ch
    else runs.push({ dir, text: ch })
  }
  for (let i = 0; i < runs.length; i++) {
    if (runs[i].dir !== 'n') continue
    let before: R['dir'] | undefined
    for (let j = i - 1; j >= 0; j--) if (runs[j].dir !== 'n') { before = runs[j].dir; break }
    let after: R['dir'] | undefined
    for (let j = i + 1; j < runs.length; j++) if (runs[j].dir !== 'n') { after = runs[j].dir; break }
    runs[i].dir = before && before === after ? before : base
  }
  const merged: VisualRun[] = []
  for (const r of runs) {
    const rtl = r.dir === 'rtl'
    const last = merged[merged.length - 1]
    if (last && last.rtl === rtl) last.text += r.text
    else merged.push({ text: r.text, rtl })
  }
  const out = merged.map(r => (r.rtl ? { text: mirror(r.text), rtl: true } : r))
  return base === 'rtl' ? out.reverse() : out
}

/**
 * Wrap a paragraph into lines no wider than `maxWidth` (`widthOf` measures a
 * logical string). Breaks at spaces; a single over-long word is cut.
 */
export function wrapParagraph(text: string, maxWidth: number, widthOf: (s: string) => number): string[] {
  const words = text.split(/[ \t]+/).filter(Boolean)
  if (!words.length) return ['']
  const lines: string[] = []
  let cur = ''
  const fits = (s: string) => widthOf(s) <= maxWidth
  for (const w of words) {
    const cand = cur ? `${cur} ${w}` : w
    if (fits(cand)) { cur = cand; continue }
    if (cur) lines.push(cur)
    if (fits(w)) { cur = w; continue }
    let piece = ''
    for (const ch of Array.from(w)) {
      if (fits(piece + ch)) piece += ch
      else { if (piece) lines.push(piece); piece = ch }
    }
    cur = piece
  }
  if (cur) lines.push(cur)
  return lines
}
