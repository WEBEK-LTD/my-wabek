import { decodeFile, readCsv, type FileEncoding } from '@/lib/csv-file'
import { MAX_IMPORT_ROWS } from '@/lib/integrations/import'
import { IMPORT_HEADERS } from '@/lib/integrations/importers'
import { parseVcards } from '@/lib/integrations/importers/vcard'
import type { LoadedRows } from './ImportMoreSources'

/** Rows of a text file of contacts; null when there are none. `choice` reads its letters another way. */
export function textFileRows(source: 'csv' | 'google_contacts' | 'vcard', name: string, bytes: Uint8Array, lang: string, choice?: FileEncoding): LoadedRows | null {
  const { text, encoding, guessed } = decodeFile(bytes, lang, choice)
  const file = guessed ? { bytes, encoding } : undefined
  if (source === 'vcard') {
    const { rows, truncated } = parseVcards(text)
    return rows.length ? { source, name, headers: [...IMPORT_HEADERS], rows, truncated, file } : null
  }
  const table = readCsv(text)
  return table?.rows.length ? { source, name, headers: table.headers, rows: table.rows.slice(0, MAX_IMPORT_ROWS), truncated: table.rows.length > MAX_IMPORT_ROWS, file } : null
}
