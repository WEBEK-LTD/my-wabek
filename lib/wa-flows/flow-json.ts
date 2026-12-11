// Flow JSON generation (pure). Two flows:
//
//   booking (endpoint-powered, data_api_version set):
//     SERVICE  service dropdown + date picker ──data_exchange──▶ our endpoint
//              (pages/api/wa-flows/endpoint/[id].ts) computes the live free
//              times for that service and day with lib/appointments and
//              answers with the TIME screen (or an error_message snackbar).
//     TIME     time dropdown + name / email / custom fields / notes,
//              Footer → complete. The answer arrives as an nfm_reply and is
//              booked by lib/wa-flows/inbound.ts with bookAppointment (the
//              same rules as the booking page), so a time taken in between
//              is still refused there and alternatives are offered.
//
//   quote (static, navigate only — no endpoint):
//     DETAILS  product / quantity / budget / deadline / notes ──navigate──▶
//     CONTACT  name / email / custom fields, Footer → complete.
//
// Every answer is read back with the BuiltMap returned next to the JSON.
import type { BookingSettings, BuiltField, BuiltMap, FieldMode, FlowLang, QuoteSettings } from './types'
import { flowText } from './texts'

// verify: the Flow JSON version Meta currently accepts for new flows (7.x in 2026).
export const FLOW_JSON_VERSION = process.env.WA_FLOW_JSON_VERSION || '7.1'
// verify: data API version for endpoint flows.
export const DATA_API_VERSION = '3.0'

export const BOOKING_FIRST_SCREEN = 'SERVICE'
export const BOOKING_TIME_SCREEN = 'TIME'
export const QUOTE_FIRST_SCREEN = 'DETAILS'
export const QUOTE_CONTACT_SCREEN = 'CONTACT'

// verify: component limits (characters).
export const LIMITS = { label: 20, footer: 30, heading: 80, subheading: 80, body: 4096, title: 30, option: 30, helper: 80 }

export type FlowComponent = Record<string, unknown> & { type: string }
export interface FlowScreen {
  id: string
  title: string
  terminal?: boolean
  success?: boolean
  data?: Record<string, unknown>
  layout: { type: 'SingleColumnLayout'; children: FlowComponent[] }
}
export interface FlowJson {
  version: string
  data_api_version?: string
  routing_model?: Record<string, string[]>
  screens: FlowScreen[]
}

export interface CustomFieldDef { key: string; label: string; type: string; options: string[] }

const cut = (s: string, n: number) => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t
}

/** Components + BuiltField for the contact part (name, email, custom fields). */
function contactComponents(lang: FlowLang, cfg: { email: FieldMode; custom: { key: string; required: boolean }[] }, defs: CustomFieldDef[]) {
  const comps: FlowComponent[] = []
  const fields: BuiltField[] = []
  comps.push({ type: 'TextInput', name: 'name', label: cut(flowText(lang, 'c_name_label'), LIMITS.label), 'input-type': 'text', required: true, 'max-chars': 80 })
  fields.push({ name: 'name', role: 'name' })
  if (cfg.email !== 'off') {
    comps.push({ type: 'TextInput', name: 'email', label: cut(flowText(lang, 'c_email_label'), LIMITS.label), 'input-type': 'email', required: cfg.email === 'required' })
    fields.push({ name: 'email', role: 'email' })
  }
  cfg.custom.forEach((c, i) => {
    const def = defs.find(d => d.key === c.key)
    if (!def) return
    const name = `cf_${i}`
    const label = cut(def.label, LIMITS.label)
    if (def.type === 'select' && def.options.length) {
      const options: Record<string, string> = {}
      const source = def.options.slice(0, 50).map((o, j) => { options[`v${j}`] = o; return { id: `v${j}`, title: cut(o, LIMITS.option) } })
      comps.push({ type: 'Dropdown', name, label, required: c.required, 'data-source': source })
      fields.push({ name, role: 'custom', key: def.key, type: 'select', options, label: def.label })
    } else if (def.type === 'date') {
      comps.push({ type: 'DatePicker', name, label, required: c.required })
      fields.push({ name, role: 'custom', key: def.key, type: 'date', label: def.label })
    } else if (def.type === 'number' || def.type === 'currency') {
      comps.push({ type: 'TextInput', name, label, 'input-type': 'number', required: c.required })
      fields.push({ name, role: 'custom', key: def.key, type: def.type, label: def.label })
    } else if (def.type !== 'file') {
      comps.push({ type: 'TextInput', name, label, 'input-type': 'text', required: c.required, 'max-chars': 200 })
      fields.push({ name, role: 'custom', key: def.key, type: 'text', label: def.label })
    }
  })
  return { comps, fields }
}

const formRefs = (fields: BuiltField[]) => Object.fromEntries(fields.map(f => [f.name, `\${form.${f.name}}`]))

/** Booking flow — see the header comment. */
export function buildBookingFlow(p: { lang: FlowLang; settings: BookingSettings; customDefs: CustomFieldDef[] }): { json: FlowJson; built: BuiltMap } {
  const { lang, settings } = p
  const contact = contactComponents(lang, settings.contact, p.customDefs)
  const fields: BuiltField[] = [...contact.fields]
  const timeChildren: FlowComponent[] = [
    { type: 'TextSubheading', text: '${data.summary}' },
    { type: 'Dropdown', name: 'slot', label: cut(flowText(lang, 'b_time_label'), LIMITS.label), required: true, 'data-source': '${data.slots}' },
    ...contact.comps,
  ]
  if (settings.notes) {
    timeChildren.push({ type: 'TextArea', name: 'notes', label: cut(flowText(lang, 'c_notes_label'), LIMITS.label), required: false, 'max-length': 500 })
    fields.push({ name: 'notes', role: 'notes' })
  }
  timeChildren.push({
    type: 'Footer',
    label: cut(flowText(lang, 'b_book'), LIMITS.footer),
    'on-click-action': {
      name: 'complete',
      payload: { kind: 'booking', service: '${data.service_id}', slot: '${form.slot}', ...formRefs(fields) },
    },
  })

  const json: FlowJson = {
    version: FLOW_JSON_VERSION,
    data_api_version: DATA_API_VERSION,
    routing_model: { [BOOKING_FIRST_SCREEN]: [BOOKING_TIME_SCREEN], [BOOKING_TIME_SCREEN]: [] },
    screens: [
      {
        id: BOOKING_FIRST_SCREEN,
        title: cut(flowText(lang, 'b_service_title'), LIMITS.title),
        data: {
          services: {
            type: 'array',
            items: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' }, description: { type: 'string' } } },
            __example__: [{ id: 'service-1', title: 'Haircut', description: '45 min' }],
          },
          min_date: { type: 'string', __example__: '2026-01-01' },
          max_date: { type: 'string', __example__: '2026-01-31' },
          unavailable_dates: { type: 'array', items: { type: 'string' }, __example__: ['2026-01-04'] },
        },
        layout: {
          type: 'SingleColumnLayout',
          children: [
            { type: 'TextSubheading', text: cut(flowText(lang, 'b_service_intro'), LIMITS.subheading) },
            { type: 'Dropdown', name: 'service', label: cut(flowText(lang, 'b_service_label'), LIMITS.label), required: true, 'data-source': '${data.services}' },
            // verify: DatePicker takes "YYYY-MM-DD" strings for min/max/unavailable dates (Flow JSON 5.0+).
            { type: 'DatePicker', name: 'date', label: cut(flowText(lang, 'b_date_label'), LIMITS.label), required: true, 'min-date': '${data.min_date}', 'max-date': '${data.max_date}', 'unavailable-dates': '${data.unavailable_dates}' },
            {
              type: 'Footer',
              label: cut(flowText(lang, 'b_continue'), LIMITS.footer),
              'on-click-action': { name: 'data_exchange', payload: { service: '${form.service}', date: '${form.date}' } },
            },
          ],
        },
      },
      {
        id: BOOKING_TIME_SCREEN,
        title: cut(flowText(lang, 'b_time_title'), LIMITS.title),
        terminal: true,
        success: true,
        data: {
          slots: {
            type: 'array',
            items: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' } } },
            __example__: [{ id: '2026-01-05T09:00:00.000Z|staff-1', title: '09:00' }],
          },
          service_id: { type: 'string', __example__: 'service-1' },
          date: { type: 'string', __example__: '2026-01-05' },
          summary: { type: 'string', __example__: 'Haircut · Mon 5 Jan' },
        },
        layout: { type: 'SingleColumnLayout', children: timeChildren },
      },
    ],
  }
  return { json, built: { kind: 'booking', fields } }
}

/** Quote request flow — see the header comment. */
export function buildQuoteFlow(p: { lang: FlowLang; settings: QuoteSettings; customDefs: CustomFieldDef[] }): { json: FlowJson; built: BuiltMap } {
  const { lang, settings } = p
  const f = settings.fields
  const details: FlowComponent[] = [{ type: 'TextSubheading', text: cut(flowText(lang, 'q_details_intro'), LIMITS.subheading) }]
  const detailFields: BuiltField[] = []
  const products: Record<string, string> = {}
  if (f.product !== 'off' && settings.products.length) {
    const source = settings.products.map(o => { products[o.id] = o.title; return { id: o.id, title: cut(o.title, LIMITS.option) } })
    details.push({ type: 'Dropdown', name: 'product', label: cut(flowText(lang, 'q_product_label'), LIMITS.label), required: f.product === 'required', 'data-source': source })
    detailFields.push({ name: 'product', role: 'product' })
  }
  if (f.quantity !== 'off') {
    details.push({ type: 'TextInput', name: 'quantity', label: cut(flowText(lang, 'q_quantity_label'), LIMITS.label), 'input-type': 'number', required: f.quantity === 'required' })
    detailFields.push({ name: 'quantity', role: 'quantity' })
  }
  if (f.budget !== 'off') {
    details.push({ type: 'TextInput', name: 'budget', label: cut(`${flowText(lang, 'q_budget_label')} (${settings.currency})`, LIMITS.label), 'input-type': 'number', required: f.budget === 'required' })
    detailFields.push({ name: 'budget', role: 'budget' })
  }
  if (f.deadline !== 'off') {
    details.push({ type: 'DatePicker', name: 'deadline', label: cut(flowText(lang, 'q_deadline_label'), LIMITS.label), required: f.deadline === 'required' })
    detailFields.push({ name: 'deadline', role: 'deadline' })
  }
  if (f.notes !== 'off') {
    details.push({ type: 'TextArea', name: 'notes', label: cut(flowText(lang, 'q_notes_label'), LIMITS.label), required: f.notes === 'required', 'max-length': 1000 })
    detailFields.push({ name: 'notes', role: 'notes' })
  }
  details.push({
    type: 'Footer',
    label: cut(flowText(lang, 'q_continue'), LIMITS.footer),
    'on-click-action': { name: 'navigate', next: { type: 'screen', name: QUOTE_CONTACT_SCREEN }, payload: formRefs(detailFields) },
  })

  const contact = contactComponents(lang, settings.contact, p.customDefs)
  const contactData = Object.fromEntries(detailFields.map(d => [d.name, { type: 'string', __example__: 'Example' }]))
  const contactChildren: FlowComponent[] = [
    { type: 'TextSubheading', text: cut(flowText(lang, 'q_contact_intro'), LIMITS.subheading) },
    ...contact.comps,
    {
      type: 'Footer',
      label: cut(flowText(lang, 'q_send'), LIMITS.footer),
      'on-click-action': {
        name: 'complete',
        payload: {
          kind: 'quote',
          ...Object.fromEntries(detailFields.map(d => [d.name, `\${data.${d.name}}`])),
          ...formRefs(contact.fields),
        },
      },
    },
  ]

  const json: FlowJson = {
    version: FLOW_JSON_VERSION,
    screens: [
      { id: QUOTE_FIRST_SCREEN, title: cut(flowText(lang, 'q_details_title'), LIMITS.title), layout: { type: 'SingleColumnLayout', children: details } },
      {
        id: QUOTE_CONTACT_SCREEN,
        title: cut(flowText(lang, 'q_contact_title'), LIMITS.title),
        terminal: true,
        success: true,
        ...(detailFields.length ? { data: contactData } : {}),
        layout: { type: 'SingleColumnLayout', children: contactChildren },
      },
    ],
  }
  return { json, built: { kind: 'quote', fields: [...detailFields, ...contact.fields], products } }
}

// ── Structural validation (before anything is sent to Meta) ─────────────────

const SCREEN_ID_RE = /^[A-Z][A-Z_]*$/
const NAME_RE = /^[a-z][a-z0-9_]*$/

function actionsOf(children: FlowComponent[]): { name: string; next?: { name?: string }; payload?: Record<string, unknown> }[] {
  const out: { name: string; next?: { name?: string }; payload?: Record<string, unknown> }[] = []
  for (const c of children) {
    for (const k of ['on-click-action', 'on-select-action']) {
      const a = c[k] as { name?: string; next?: { name?: string }; payload?: Record<string, unknown> } | undefined
      if (a && typeof a.name === 'string') out.push(a as { name: string })
    }
  }
  return out
}

const refsIn = (v: unknown, kind: 'data' | 'form'): string[] => {
  const s = JSON.stringify(v ?? null)
  const re = kind === 'data' ? /\$\{data\.([a-zA-Z0-9_]+)\}/g : /\$\{form\.([a-zA-Z0-9_]+)\}/g
  return Array.from(s.matchAll(re)).map(m => m[1])
}

/** Returns a list of problems (empty = structurally valid). Meta validates again on upload. */
export function validateFlowJson(json: FlowJson): string[] {
  const errors: string[] = []
  if (!json || typeof json.version !== 'string' || !/^\d+\.\d+$/.test(json.version)) errors.push('version must be "major.minor"')
  const screens = Array.isArray(json?.screens) ? json.screens : []
  if (!screens.length) errors.push('screens must not be empty')
  const ids = new Set<string>()
  let usesExchange = false
  let terminalWithComplete = 0
  for (const s of screens) {
    if (!SCREEN_ID_RE.test(s.id) || s.id === 'SUCCESS') errors.push(`screen id "${s.id}" is invalid`)
    if (ids.has(s.id)) errors.push(`duplicate screen id "${s.id}"`)
    ids.add(s.id)
    if (!s.title) errors.push(`${s.id}: title is required`)
    const children = s.layout?.children || []
    if (s.layout?.type !== 'SingleColumnLayout') errors.push(`${s.id}: layout must be SingleColumnLayout`)
    const footers = children.filter(c => c.type === 'Footer')
    if (footers.length !== 1) errors.push(`${s.id}: exactly one Footer is required`)
    const names = children.map(c => c.name).filter((n): n is string => typeof n === 'string')
    for (const n of names) if (!NAME_RE.test(n)) errors.push(`${s.id}: component name "${n}" is invalid`)
    if (new Set(names).size !== names.length) errors.push(`${s.id}: component names must be unique`)
    for (const c of children) {
      if (typeof c.label === 'string' && c.type !== 'Footer' && c.label.length > LIMITS.label) errors.push(`${s.id}: label "${c.label}" is too long`)
      if (c.type === 'Footer' && typeof c.label === 'string' && c.label.length > LIMITS.footer) errors.push(`${s.id}: footer label is too long`)
    }
    const declared = new Set(Object.keys(s.data || {}))
    for (const r of refsIn(children, 'data')) if (!declared.has(r)) errors.push(`${s.id}: \${data.${r}} is not declared in the screen data`)
    for (const [k, v] of Object.entries(s.data || {})) {
      if (!v || typeof v !== 'object' || !('type' in (v as object)) || !('__example__' in (v as object))) errors.push(`${s.id}: data.${k} needs a type and an __example__`)
    }
    const nameSet = new Set(names)
    const acts = actionsOf(children)
    for (const a of acts) {
      if (!['complete', 'navigate', 'data_exchange'].includes(a.name)) errors.push(`${s.id}: unknown action "${a.name}"`)
      if (a.name === 'data_exchange') usesExchange = true
      if (a.name === 'navigate' && !ids.has(a.next?.name || '') && !screens.some(x => x.id === a.next?.name)) errors.push(`${s.id}: navigate target "${a.next?.name}" does not exist`)
      for (const r of refsIn(a.payload, 'form')) if (!nameSet.has(r)) errors.push(`${s.id}: \${form.${r}} has no component`)
    }
    if (s.terminal) {
      if (acts.some(a => a.name === 'complete')) terminalWithComplete++
      else errors.push(`${s.id}: a terminal screen needs a complete action`)
    } else if (acts.some(a => a.name === 'complete')) errors.push(`${s.id}: complete is only allowed on a terminal screen`)
  }
  if (!terminalWithComplete) errors.push('at least one terminal screen with a complete action is required')
  if (usesExchange && !json.data_api_version) errors.push('data_api_version is required with data_exchange')
  if (!usesExchange && json.data_api_version) errors.push('data_api_version is only allowed for endpoint flows')
  if (json.routing_model) {
    for (const [from, tos] of Object.entries(json.routing_model)) {
      if (!ids.has(from)) errors.push(`routing_model: unknown screen "${from}"`)
      for (const t of tos) if (!ids.has(t)) errors.push(`routing_model: unknown screen "${t}"`)
    }
  } else if (usesExchange) errors.push('routing_model is required with data_exchange')
  return errors
}
