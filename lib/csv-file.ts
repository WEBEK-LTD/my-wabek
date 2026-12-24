// Text files a person picks from their computer. Excel in Arabic or Turkish saves
// CSV in the Windows code page of the computer, not in UTF-8: read as UTF-8 every
// name in it became "????". Used in the browser and in tests.
import Papa from 'papaparse'

export type FileEncoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1256' | 'windows-1254'
/** The ones a person can choose between; windows-1254 also reads Western European files (French, Spanish …). */
export const FILE_ENCODINGS = ['utf-8', 'windows-1256', 'windows-1254'] as const

export interface DecodedText {
  text: string
  encoding: FileEncoding
  /** The file does not say its encoding and is not UTF-8: show the choice next to the sample rows. */
  guessed: boolean
}

const utf8 = (bytes: Uint8Array): string | null => {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { return null }
}

/** Arabic words are runs of high bytes; accented letters stand alone between Latin ones. */
function looksArabic(bytes: Uint8Array): boolean | null {
  let high = 0, inRun = 0
  const isHigh = (i: number) => bytes[i] >= 0xc0
  for (let i = 0; i < bytes.length && high < 5000; i++) {
    if (!isHigh(i)) continue
    high++
    if (isHigh(i - 1) || isHigh(i + 1)) inRun++
  }
  return high ? inRun / high > 0.6 : null
}

export function decodeFile(bytes: Uint8Array, lang: string, choice?: FileEncoding): DecodedText {
  if (choice) return { text: new TextDecoder(choice).decode(bytes), encoding: choice, guessed: true }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(bytes), encoding: 'utf-16le', guessed: false }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(bytes), encoding: 'utf-16be', guessed: false }
  const text = utf8(bytes)
  if (text !== null) return { text, encoding: 'utf-8', guessed: false }
  const arabic = looksArabic(bytes) ?? lang === 'ar'
  const encoding = arabic ? 'windows-1256' : 'windows-1254'
  return { text: new TextDecoder(encoding).decode(bytes), encoding, guessed: true }
}

const NO_NAME = 'Column '
export interface CsvTable { headers: string[]; rows: Array<Record<string, string>> }

/** Header row + rows; null when there is no header. A repeated column name gets a number. */
export function readCsv(text: string): CsvTable | null {
  const clean = text.replace(/^\uFEFF/, '')
  if (clean.includes('\u0000')) return null // an Excel workbook or a picture with the wrong name
  const res = Papa.parse<Record<string, string>>(clean, { header: true, skipEmptyLines: 'greedy', transformHeader: (h, i) => h.trim() || `${NO_NAME}${i + 1}` })
  // A column without a name is only worth showing when it holds something (lines often end in a spare comma).
  const headers = (res.meta.fields || []).filter(h => !h.startsWith(NO_NAME) || res.data.some(r => String(r[h] ?? '').trim()))
  return headers.length ? { headers, rows: res.data } : null
}
