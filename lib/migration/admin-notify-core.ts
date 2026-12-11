// Text of the WABEK-team alert for a new migration-service request (crm/gaps #4). PURE.

export interface MigrationAlertInput {
  origin: 'public' | 'app' | 'api'
  source_crm: string
  source_other?: string | null
  data_size: string
  contact_name: string
  contact_email: string
  company?: string | null
  billing?: string | null
  price?: number | null
  currency?: string | null
}

const one = (s: unknown, max: number) => String(s ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, max)

export function migrationAlertText(p: MigrationAlertInput): { title: string; message: string; params: Record<string, string> } {
  const from = one(p.company, 120) || one(p.contact_name, 120) || one(p.contact_email, 200)
  const source = p.source_crm === 'other' && p.source_other ? one(p.source_other, 80) : one(p.source_crm, 30)
  const price = p.billing === 'paid' && Number(p.price) > 0 ? `${Number(p.price)} ${one(p.currency, 8)}`.trim() : p.billing === 'quote' ? 'quote needed' : 'free'
  const via = p.origin === 'public' ? 'the public /migrate page' : p.origin === 'api' ? 'the API' : 'the dashboard'
  return {
    title: `New migration request from ${from}`,
    message: `${one(p.contact_name, 120)} <${one(p.contact_email, 200)}> asked to migrate from ${source} (${one(p.data_size, 20)} data, ${price}) via ${via}.`,
    params: { from, source, size: one(p.data_size, 20) },
  }
}
