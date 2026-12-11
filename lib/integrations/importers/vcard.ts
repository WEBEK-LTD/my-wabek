// vCard (.vcf) reader for Google Contacts / iPhone / Android exports (#130).
// vCard 2.1, 3.0 and 4.0: line folding, quoted-printable (2.1), escaped
// characters, grouped properties ("item1.TEL"). Pure — runs in the browser.
import { type ImportRow, toImportRow } from './rows'

export const MAX_VCARDS = 10000

function unfold(text: string): string[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  for (const l of lines) {
    if ((l.startsWith(' ') || l.startsWith('\t')) && out.length) out[out.length - 1] += l.slice(1)
    else if (out.length && /=$/.test(out[out.length - 1]) && /ENCODING=QUOTED-PRINTABLE/i.test(out[out.length - 1])) out[out.length - 1] = out[out.length - 1].slice(0, -1) + l
    else out.push(l)
  }
  return out
}

function decodeQp(v: string, charset = 'utf-8'): string {
  const bytes: number[] = []
  for (let i = 0; i < v.length; i++) {
    if (v[i] === '=' && /^[0-9A-F]{2}$/i.test(v.slice(i + 1, i + 3))) { bytes.push(parseInt(v.slice(i + 1, i + 3), 16)); i += 2 }
    else bytes.push(v.charCodeAt(i) & 0xff)
  }
  try { return new TextDecoder(charset).decode(new Uint8Array(bytes)) } catch { return new TextDecoder().decode(new Uint8Array(bytes)) }
}

const unescape = (v: string) => v.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim()

/** Split on `sep` not preceded by a backslash. */
function splitUnescaped(v: string, sep: string): string[] {
  const out: string[] = []
  let cur = ''
  for (let i = 0; i < v.length; i++) {
    if (v[i] === '\\' && i + 1 < v.length) { cur += v[i] + v[i + 1]; i++; continue }
    if (v[i] === sep) { out.push(cur); cur = ''; continue }
    cur += v[i]
  }
  out.push(cur)
  return out
}

interface Prop { name: string; params: string; value: string }

function parseLine(line: string): Prop | null {
  const idx = line.indexOf(':')
  if (idx <= 0) return null
  const head = line.slice(0, idx)
  let value = line.slice(idx + 1)
  const [rawName, ...params] = head.split(';')
  const name = rawName.replace(/^[^.]+\./, '').toUpperCase()
  const p = params.join(';')
  if (/ENCODING=QUOTED-PRINTABLE/i.test(p)) value = decodeQp(value, (p.match(/CHARSET=([\w-]+)/i) || [])[1])
  return { name, params: p.toUpperCase(), value }
}

/** Contacts in a .vcf file as import rows (cards without a phone are kept; the wizard flags them). */
export function parseVcards(text: string): { rows: ImportRow[]; truncated: boolean } {
  const rows: ImportRow[] = []
  let card: Prop[] | null = null
  let truncated = false
  for (const line of unfold(text.replace(/^﻿/, ''))) {
    const t = line.trim()
    if (/^BEGIN:VCARD$/i.test(t)) { card = []; continue }
    if (/^END:VCARD$/i.test(t)) {
      if (card) {
        if (rows.length >= MAX_VCARDS) { truncated = true; break }
        rows.push(cardToRow(card))
      }
      card = null
      continue
    }
    if (card) { const p = parseLine(line); if (p) card.push(p) }
  }
  return { rows, truncated }
}

function cardToRow(props: Prop[]): ImportRow {
  const get = (n: string) => props.filter(p => p.name === n)
  const n = get('N')[0]
  const [last = '', first = '', middle = ''] = n ? splitUnescaped(n.value, ';').map(unescape) : []
  const tels = get('TEL')
  // Mobile / WhatsApp / preferred numbers first.
  const rank = (p: Prop) => (/CELL|MOBILE|WHATSAPP/.test(p.params) ? 0 : /PREF/.test(p.params) ? 1 : 2)
  const phones = tels.sort((a, b) => rank(a) - rank(b)).map(p => unescape(p.value.replace(/^tel:/i, '')))
  const org = get('ORG')[0]
  const cats = get('CATEGORIES').flatMap(p => splitUnescaped(p.value, ',').map(unescape))
  return toImportRow({
    first: [first, middle].filter(Boolean).join(' '), last, full: unescape(get('FN')[0]?.value || ''),
    phones, email: unescape(get('EMAIL')[0]?.value || ''),
    company: org ? unescape(splitUnescaped(org.value, ';')[0]) : '',
    tags: cats.filter(c => !/^(myContacts|starred)$/i.test(c)),
  })
}
