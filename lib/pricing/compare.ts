// Plan comparison model for the public pricing page — pure, no imports, so it
// runs in node:test (tests/pricing/compare.test.ts) as well as in the browser.
//
// Every row is driven by real `plans` columns as returned by GET /api/plans
// (which exposes every allow_* / max_* column). Nothing here states what a
// tier includes: the cells come from each plan row.
//
//   allow_*  boolean  true = included, false / missing = not included
//   max_*    integer  -1 (or ≥ UNLIMITED_FROM) = unlimited, 0 / missing = not included
//
// A row is only shown when at least one plan row has one of its columns AND at
// least one plan includes it — a column that was never migrated, or a feature
// no plan sells, produces no row. A group without rows is hidden.

export type PlanRow = { id: string; name: string; [column: string]: unknown }

/** How a limit is expressed. */
export type LimitUnit = 'count' | 'month' | 'mb' | 'per_cart'

export interface RowDef {
  /** Dictionary key suffix (locales/public/pricing-crm.ts → `row_<id>`). */
  id: string
  /** allow_* column that switches the feature on. */
  gate?: string
  /** max_* column with the limit (when the gate is on, or alone). */
  limit?: string
  unit?: LimitUnit
}

export interface GroupDef { id: string; rows: RowDef[] }

/** Comparison groups, in display order. Column names come from the migrations named per group. */
export const COMPARE_GROUPS: GroupDef[] = [
  {
    // Core plan limits (base plans table) — the comparison shown before the CRM work.
    id: 'essentials',
    rows: [
      { id: 'messages', limit: 'max_messages_month', unit: 'month' },
      { id: 'contacts', limit: 'max_contacts' },
      { id: 'instances', limit: 'max_instances' },
      { id: 'team', limit: 'max_team_members' },
      { id: 'campaigns', limit: 'max_campaigns' },
      { id: 'segments', limit: 'max_segments' },
      { id: 'quick_replies', limit: 'max_quick_replies' },
      { id: 'links', limit: 'max_links' },
      { id: 'chatbot', gate: 'allow_chatbot', limit: 'max_chatbot_flows' },
      { id: 'ai', gate: 'allow_ai', limit: 'max_ai_replies' },
      { id: 'automation', gate: 'allow_automation' },
      { id: 'analytics', gate: 'allow_analytics' },
      { id: 'api', gate: 'allow_api_access' },
      { id: 'white_label', gate: 'allow_white_label' },
      { id: 'sub_accounts', gate: 'allow_sub_accounts', limit: 'max_sub_accounts' },
      { id: 'reseller', gate: 'allow_reseller' },
    ],
  },
  {
    // 100_crm_core
    id: 'crm',
    rows: [
      { id: 'crm', gate: 'allow_crm' },
      { id: 'pipelines', gate: 'allow_crm', limit: 'max_pipelines' },
      { id: 'open_deals', gate: 'allow_crm', limit: 'max_open_deals' },
      { id: 'crm_api', gate: 'allow_crm_api' },
    ],
  },
  {
    // 110_crm_contacts_tasks, 166 (files), 150 (import)
    id: 'customers',
    rows: [
      { id: 'customers', gate: 'allow_crm_customers' },
      { id: 'custom_fields', limit: 'max_crm_custom_fields' },
      { id: 'saved_views', limit: 'max_crm_saved_views' },
      { id: 'dedupe', gate: 'allow_crm_dedupe' },
      { id: 'lead_scoring', gate: 'allow_lead_scoring' },
      { id: 'contact_import', gate: 'allow_contact_import' },
      { id: 'contact_files', gate: 'allow_contact_files', limit: 'max_file_storage_mb', unit: 'mb' },
    ],
  },
  {
    // 142_commerce_plans, 186 (quotes), 120 (COD, receipts)
    id: 'commerce',
    rows: [
      { id: 'commerce', gate: 'allow_commerce' },
      { id: 'products', gate: 'allow_commerce', limit: 'max_products' },
      { id: 'orders', gate: 'allow_commerce', limit: 'max_orders_month', unit: 'month' },
      { id: 'price_lists', gate: 'allow_price_lists' },
      { id: 'quotes', gate: 'allow_quotes', limit: 'max_quotes_month', unit: 'month' },
      { id: 'cod', gate: 'allow_cod_confirm', limit: 'max_cod_orders_month', unit: 'month' },
      { id: 'receipts', gate: 'allow_receipt_ai', limit: 'max_receipt_scans_month', unit: 'month' },
    ],
  },
  {
    // 186_growth_plan_columns, 120 (ads attribution, WhatsApp links)
    id: 'growth',
    rows: [
      { id: 'loyalty', gate: 'allow_loyalty', limit: 'max_coupons' },
      { id: 'referrals', gate: 'allow_referrals' },
      { id: 'reviews', gate: 'allow_review_requests' },
      { id: 'auto_campaigns', gate: 'allow_auto_campaigns' },
      { id: 'cart_recovery', gate: 'allow_cart_recovery', limit: 'max_cart_reminders', unit: 'per_cart' },
      { id: 'ads_attribution', gate: 'allow_ads_attribution' },
      { id: 'wa_links', gate: 'allow_wa_links', limit: 'max_wa_links' },
    ],
  },
  {
    // 166_crm_support_plans
    id: 'support',
    rows: [
      { id: 'helpdesk', gate: 'allow_helpdesk' },
      { id: 'csat', gate: 'allow_csat' },
      { id: 'kb', gate: 'allow_knowledge_base', limit: 'max_kb_articles' },
      { id: 'esign', gate: 'allow_esign' },
      { id: 'warranties', gate: 'allow_warranties' },
    ],
  },
  {
    // 170_appointments
    id: 'scheduling',
    rows: [
      { id: 'appointments', gate: 'allow_appointments' },
      { id: 'booking_staff', gate: 'allow_appointments', limit: 'max_booking_staff' },
      { id: 'deposits', gate: 'allow_booking_deposits' },
      { id: 'queue', gate: 'allow_queue', limit: 'max_queue_lines' },
      { id: 'events', gate: 'allow_events', limit: 'max_events_month', unit: 'month' },
      { id: 'gcal', gate: 'allow_google_calendar_sync' },
    ],
  },
  {
    // 130_number_health
    id: 'sending',
    rows: [
      { id: 'number_health', gate: 'allow_number_health' },
      { id: 'warmup', gate: 'allow_warmup', limit: 'max_warmup_numbers' },
      { id: 'send_rules', gate: 'allow_send_rules' },
      { id: 'template_assistant', gate: 'allow_template_assistant', limit: 'max_template_assists_month', unit: 'month' },
      { id: 'messaging_cost', gate: 'allow_messaging_cost' },
      { id: 'best_send_time', gate: 'allow_best_send_time' },
      { id: 'ab_tests', gate: 'allow_ab_tests' },
    ],
  },
  {
    // 213_onboarding_plan_columns
    id: 'onboarding',
    rows: [
      { id: 'industry_templates', gate: 'allow_industry_templates' },
      { id: 'lead_forms', gate: 'allow_lead_forms', limit: 'max_lead_forms' },
      { id: 'wa_button', gate: 'allow_wa_button' },
      { id: 'chat_widget', gate: 'allow_chat_widget' },
      { id: 'wa_flows', gate: 'allow_wa_flows', limit: 'max_wa_flows' },
    ],
  },
  {
    // 150_crm_integrations
    id: 'integrations',
    rows: [
      { id: 'connections', limit: 'max_integration_connections' },
      { id: 'store_connectors', gate: 'allow_store_connectors' },
      { id: 'shipping_connectors', gate: 'allow_shipping_connectors' },
      { id: 'accounting_connectors', gate: 'allow_accounting_connectors' },
      { id: 'einvoicing', gate: 'allow_einvoicing' },
      { id: 'crm_connectors', gate: 'allow_crm_connectors' },
    ],
  },
]

/** Limits at or above this are placeholders for "no limit" (same rule as components/marketing/plans.tsx). */
export const UNLIMITED_FROM = 1_000_000

export type Cell =
  | { kind: 'no' }
  | { kind: 'yes' }
  | { kind: 'unlimited'; unit?: LimitUnit }
  | { kind: 'limit'; value: number; unit?: LimitUnit }

export interface CompareRow { id: string; cells: Cell[] }
export interface CompareGroup { id: string; rows: CompareRow[] }

const has = (p: PlanRow, col?: string) => !!col && p[col] !== undefined && p[col] !== null

function toNumber(v: unknown): number | null {
  if (v === undefined || v === null || v === '' || typeof v === 'boolean') return null
  const n = typeof v === 'number' ? v : Number(v)
  return Number.isFinite(n) ? n : null
}

/** The cell of one plan for one row. Missing columns count as "not included". */
export function cellFor(plan: PlanRow, row: RowDef): Cell {
  if (row.gate && plan[row.gate] !== true) return { kind: 'no' }
  if (!row.limit) return { kind: 'yes' }
  const n = toNumber(plan[row.limit])
  // Gate on, but the limit column is missing: the feature is included, its cap unknown.
  if (n === null) return row.gate ? { kind: 'yes' } : { kind: 'no' }
  if (n < 0 || n >= UNLIMITED_FROM) return { kind: 'unlimited', unit: row.unit }
  if (n === 0) return { kind: 'no' }
  return { kind: 'limit', value: n, unit: row.unit }
}

export const isIncluded = (c: Cell) => c.kind !== 'no'

/** Groups → rows → one cell per plan (same order as `plans`). */
export function buildCompare(plans: PlanRow[], groups: GroupDef[] = COMPARE_GROUPS): CompareGroup[] {
  if (!plans.length) return []
  const out: CompareGroup[] = []
  for (const g of groups) {
    const rows: CompareRow[] = []
    for (const r of g.rows) {
      if (!plans.some(p => has(p, r.gate) || has(p, r.limit))) continue
      const cells = plans.map(p => cellFor(p, r))
      if (!cells.some(isIncluded)) continue
      rows.push({ id: r.id, cells })
    }
    if (rows.length) out.push({ id: g.id, rows })
  }
  return out
}

/** Rank of a cell, to tell whether a plan offers more than the one before it. */
function rank(c: Cell): number {
  if (c.kind === 'no') return 0
  if (c.kind === 'yes') return 1
  if (c.kind === 'limit') return 1 + c.value
  return Number.MAX_SAFE_INTEGER
}

export interface Highlight { groupId: string; rowId: string; cell: Cell }

/**
 * Short per-plan highlights for the pricing cards, from the same comparison:
 * what each plan adds over the plan before it (first plan: what it includes),
 * skipping the `essentials` group, which the cards' own feature lists cover.
 */
export function planHighlights(groups: CompareGroup[], planIndex: number, max = 4, skip: string[] = ['essentials']): Highlight[] {
  const out: (Highlight & { isNew: boolean })[] = []
  for (const g of groups) {
    if (skip.includes(g.id)) continue
    for (const r of g.rows) {
      const c = r.cells[planIndex]
      if (!c || !isIncluded(c)) continue
      const prev = planIndex > 0 ? r.cells[planIndex - 1] : undefined
      if (prev && rank(prev) >= rank(c)) continue
      out.push({ groupId: g.id, rowId: r.id, cell: c, isNew: !prev || prev.kind === 'no' })
    }
  }
  // Features the plan newly unlocks come before higher limits; then one item
  // per group so the card shows breadth, then fill up in order.
  const ordered = [...out.filter(h => h.isNew), ...out.filter(h => !h.isNew)]
  const firsts = ordered.filter((h, i) => ordered.findIndex(o => o.groupId === h.groupId) === i)
  const rest = ordered.filter(h => !firsts.includes(h))
  return [...firsts, ...rest].slice(0, max).map(({ groupId, rowId, cell }) => ({ groupId, rowId, cell }))
}

export interface CellText { unlimited: string; perMonth: string; perCart: string; gb: string; mb: string }

/** Text of a limit / unlimited cell (yes / no cells are icons → ''). `fmt` formats numbers for the locale. */
export function formatCell(c: Cell, text: CellText, fmt: (n: number) => string = n => n.toLocaleString('en-US')): string {
  if (c.kind === 'unlimited') return text.unlimited
  if (c.kind !== 'limit') return ''
  if (c.unit === 'mb') {
    if (c.value >= 1024 && c.value % 1024 === 0) return text.gb.replace('{n}', fmt(c.value / 1024))
    return text.mb.replace('{n}', fmt(c.value))
  }
  const n = fmt(c.value)
  if (c.unit === 'month') return text.perMonth.replace('{n}', n)
  if (c.unit === 'per_cart') return text.perCart.replace('{n}', n)
  return n
}
