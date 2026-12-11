// BI connectors (#104): read-only datasets, CSV and OData-style JSON. Pure.
// Looker Studio (a Community Connector built from docs/…/bi-connectors.md, or
// any JSON/CSV fetcher) and Power BI (Web source with a header, or OData feed).

export type ColType = 'string' | 'number' | 'date' | 'datetime' | 'boolean'
export interface Col { name: string; type: ColType; label: string }
export interface Dataset { key: DatasetKey; label: string; description: string; columns: Col[]; dated: boolean }

export const DATASETS = [
  {
    key: 'deals', label: 'Deals', dated: true,
    description: 'Every deal created or closed in the period, with its stage, owner, value and value in the report currency.',
    columns: [
      { name: 'id', type: 'string', label: 'Deal ID' }, { name: 'title', type: 'string', label: 'Title' },
      { name: 'pipeline', type: 'string', label: 'Pipeline' }, { name: 'stage', type: 'string', label: 'Stage' },
      { name: 'status', type: 'string', label: 'Status' }, { name: 'value', type: 'number', label: 'Value' },
      { name: 'currency', type: 'string', label: 'Currency' }, { name: 'value_report', type: 'number', label: 'Value (report currency)' },
      { name: 'probability', type: 'number', label: 'Probability %' }, { name: 'source', type: 'string', label: 'Source' },
      { name: 'owner', type: 'string', label: 'Owner' }, { name: 'lost_reason', type: 'string', label: 'Lost reason' },
      { name: 'created_at', type: 'datetime', label: 'Created' }, { name: 'closed_at', type: 'datetime', label: 'Closed' },
      { name: 'expected_close_date', type: 'date', label: 'Expected close' },
    ],
  },
  {
    key: 'revenue_daily', label: 'Revenue by day', dated: true,
    description: 'Won deal value, won deals and new deals per day (report currency, account time zone).',
    columns: [
      { name: 'date', type: 'date', label: 'Date' }, { name: 'revenue', type: 'number', label: 'Revenue' },
      { name: 'deals_won', type: 'number', label: 'Deals won' }, { name: 'deals_created', type: 'number', label: 'Deals created' },
      { name: 'currency', type: 'string', label: 'Currency' },
    ],
  },
  {
    key: 'pipeline', label: 'Open pipeline by stage', dated: false,
    description: 'Current open deals per stage: count, value and weighted value.',
    columns: [
      { name: 'pipeline', type: 'string', label: 'Pipeline' }, { name: 'stage', type: 'string', label: 'Stage' },
      { name: 'position', type: 'number', label: 'Position' }, { name: 'deals', type: 'number', label: 'Open deals' },
      { name: 'value', type: 'number', label: 'Value' }, { name: 'weighted_value', type: 'number', label: 'Weighted value' },
      { name: 'currency', type: 'string', label: 'Currency' },
    ],
  },
  {
    key: 'stage_velocity', label: 'Stage velocity', dated: true,
    description: 'Average and median days deals spent in each stage (stage exits in the period).',
    columns: [
      { name: 'pipeline', type: 'string', label: 'Pipeline' }, { name: 'stage', type: 'string', label: 'Stage' },
      { name: 'avg_days', type: 'number', label: 'Average days' }, { name: 'median_days', type: 'number', label: 'Median days' },
      { name: 'samples', type: 'number', label: 'Stage exits' }, { name: 'open_now', type: 'number', label: 'Open now' },
    ],
  },
  {
    key: 'lost_reasons', label: 'Lost reasons', dated: true,
    description: 'Deals lost in the period grouped by reason.',
    columns: [
      { name: 'reason', type: 'string', label: 'Reason' }, { name: 'deals', type: 'number', label: 'Deals' },
      { name: 'value', type: 'number', label: 'Value' }, { name: 'currency', type: 'string', label: 'Currency' },
    ],
  },
  {
    key: 'agents', label: 'Agent performance', dated: true,
    description: 'Per team member: messages sent, conversations, average first-response minutes, deals won, revenue, CSAT.',
    columns: [
      { name: 'member', type: 'string', label: 'Member' }, { name: 'messages_sent', type: 'number', label: 'Messages sent' },
      { name: 'conversations', type: 'number', label: 'Conversations' }, { name: 'avg_response_min', type: 'number', label: 'Avg response (min)' },
      { name: 'deals_won', type: 'number', label: 'Deals won' }, { name: 'revenue', type: 'number', label: 'Revenue' },
      { name: 'csat_pct', type: 'number', label: 'CSAT %' }, { name: 'currency', type: 'string', label: 'Currency' },
    ],
  },
] as const satisfies readonly (Omit<Dataset, 'key'> & { key: string })[]

export type DatasetKey = (typeof DATASETS)[number]['key']
export const datasetDef = (k: string): Dataset | undefined => (DATASETS as readonly Dataset[]).find(d => d.key === k)

export type Row = Record<string, string | number | boolean | null>

/** CSV cell: quoted when needed; text starting with = + - @ is prefixed (formula injection). */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : ''
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  let s = String(v)
  if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?[\d\s().-]+$/.test(s)) s = `'${s}`
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv(cols: readonly Col[], rows: Row[]): string {
  return [cols.map(c => csvCell(c.name)).join(','), ...rows.map(r => cols.map(c => csvCell(r[c.name])).join(','))].join('\r\n') + '\r\n'
}

const EDM: Record<ColType, string> = { string: 'Edm.String', number: 'Edm.Double', date: 'Edm.Date', datetime: 'Edm.DateTimeOffset', boolean: 'Edm.Boolean' }
const entityName = (k: string) => k.split('_').map(p => p[0].toUpperCase() + p.slice(1)).join('')

/** OData v4 CSDL ($metadata) for every dataset; each gets a synthetic `row` key. */
export function odataMetadata(): string {
  const types = (DATASETS as readonly Dataset[]).map(d => [
    `      <EntityType Name="${entityName(d.key)}">`,
    '        <Key><PropertyRef Name="row"/></Key>',
    '        <Property Name="row" Type="Edm.Int32" Nullable="false"/>',
    ...d.columns.map(c => `        <Property Name="${c.name}" Type="${EDM[c.type]}"/>`),
    '      </EntityType>',
  ].join('\n')).join('\n')
  const sets = (DATASETS as readonly Dataset[]).map(d => `        <EntitySet Name="${d.key}" EntityType="Wabek.Reports.${entityName(d.key)}"/>`).join('\n')
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<edmx:Edmx Version="4.0" xmlns:edmx="http://docs.oasis-open.org/odata/ns/edmx">',
    '  <edmx:DataServices>',
    '    <Schema Namespace="Wabek.Reports" xmlns="http://docs.oasis-open.org/odata/ns/edm">',
    types,
    '      <EntityContainer Name="Reports">',
    sets,
    '      </EntityContainer>',
    '    </Schema>',
    '  </edmx:DataServices>',
    '</edmx:Edmx>',
  ].join('\n')
}

/** Service document (GET …/odata). */
export function odataService(base: string) {
  return { '@odata.context': `${base}/$metadata`, value: (DATASETS as readonly Dataset[]).map(d => ({ name: d.key, kind: 'EntitySet', url: d.key })) }
}

/** $top / $skip paging (max 5000 per page) with a nextLink. */
export function odataPage(base: string, set: string, rows: Row[], q: { top?: unknown; skip?: unknown }, extra: string) {
  const top = Math.max(1, Math.min(5000, parseInt(String(q.top ?? '5000'), 10) || 5000))
  const skip = Math.max(0, parseInt(String(q.skip ?? '0'), 10) || 0)
  const page = rows.slice(skip, skip + top).map((r, i) => ({ row: skip + i + 1, ...r }))
  const out: Record<string, unknown> = { '@odata.context': `${base}/$metadata#${set}`, value: page }
  if (skip + top < rows.length) out['@odata.nextLink'] = `${base}/${set}?$top=${top}&$skip=${skip + top}${extra}`
  return out
}

/** Looker Studio-style schema (dataType STRING / NUMBER / BOOLEAN; dates as YEAR_MONTH_DAY). */
export function lookerSchema(d: Dataset) {
  return d.columns.map(c => ({
    name: c.name, label: c.label,
    dataType: c.type === 'number' ? 'NUMBER' : c.type === 'boolean' ? 'BOOLEAN' : 'STRING',
    semantics: c.type === 'number' ? { conceptType: 'METRIC' } : c.type === 'date' ? { conceptType: 'DIMENSION', semanticType: 'YEAR_MONTH_DAY' } : c.type === 'datetime' ? { conceptType: 'DIMENSION', semanticType: 'YEAR_MONTH_DAY_SECOND' } : { conceptType: 'DIMENSION' },
  }))
}
