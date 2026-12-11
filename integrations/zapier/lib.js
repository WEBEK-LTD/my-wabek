'use strict'
// Shared helpers of the WABEK Zapier app.

const DEFAULT_BASE = 'https://waabek.com'

/** Account's WABEK address (white-label domains differ), without a trailing slash. */
const baseUrl = bundle => String((bundle.authData && bundle.authData.base_url) || DEFAULT_BASE).replace(/\/+$/, '')

const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v)

/**
 * Same shape as the WABEK samples endpoint (lib/automation-hooks/catalog.ts
 * flattenEventData): the nested record ({ deal: {…} }) spread at the top
 * level, nested objects as a__b, always an `id`.
 */
const NESTED = { 'deal.created': 'deal', 'deal.stage_changed': 'deal', 'deal.won': 'deal', 'deal.lost': 'deal', 'order.paid': 'order', 'ticket.created': 'ticket', 'appointment.booked': 'appointment' }
function flatten(event, data, fallbackId) {
  const nested = NESTED[event]
  let base = Object.assign({}, data)
  if (nested && isObj(data[nested])) {
    base = Object.assign({}, data[nested])
    for (const k of Object.keys(data)) if (k !== nested) base[k] = data[k]
  }
  const out = {}
  for (const k of Object.keys(base)) {
    const v = base[k]
    if (isObj(v)) for (const k2 of Object.keys(v)) out[`${k}__${k2}`] = isObj(v[k2]) ? JSON.stringify(v[k2]) : v[k2]
    else out[k] = v
  }
  if (out.id === undefined || out.id === null || out.id === '') out.id = out.contact_id || out.message_id || fallbackId || `${event}:${out.phone || out.created_at || ''}`
  return out
}

module.exports = { baseUrl, flatten, DEFAULT_BASE }
