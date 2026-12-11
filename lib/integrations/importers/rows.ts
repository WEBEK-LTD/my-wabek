// Shared shape of the rows every import source hands to the import wizard
// (column mapping → lib/integrations/import.ts). Pure, no server imports.
export const IMPORT_HEADERS = ['First name', 'Last name', 'Full name', 'Phone', 'Phone 2', 'Email', 'Company', 'Tags'] as const
export type ImportRow = Record<(typeof IMPORT_HEADERS)[number], string>

export interface RowInput {
  first?: unknown; last?: unknown; full?: unknown; phones?: unknown[]; email?: unknown; company?: unknown; tags?: unknown[]
}

const s = (v: unknown) => (v === null || v === undefined ? '' : String(v).trim())

/** One import row. Phones stay raw (the wizard applies the default country code). */
export function toImportRow(r: RowInput): ImportRow {
  const phones = (r.phones || []).map(s).filter(Boolean)
  const first = s(r.first), last = s(r.last)
  return {
    'First name': first, 'Last name': last, 'Full name': first || last ? '' : s(r.full),
    Phone: phones[0] || '', 'Phone 2': phones[1] || '', Email: s(r.email).toLowerCase(), Company: s(r.company),
    Tags: Array.from(new Set((r.tags || []).map(s).filter(Boolean))).join(', '),
  }
}

export interface SourcePage { rows: ImportRow[]; next: string | null; total?: number | null }
