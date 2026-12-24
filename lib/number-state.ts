// State of a WhatsApp number as people should see it: its `status` together
// with what the QR server or Meta says about it. Pure (browser + server).

/** Meta's statuses of a number that is not registered with the Cloud API: it can neither send nor receive. */
export const UNREGISTERED_META = ['DISCONNECTED', 'PENDING', 'UNVERIFIED'] as const
export const isUnregistered = (metaStatus: unknown) => (UNREGISTERED_META as readonly string[]).includes(String(metaStatus || '').toUpperCase())

export interface NumberStateInput {
  status: string
  instance_type?: string | null
  offline_since?: string | null
  lost_notified_at?: string | null
  meta_status?: string | null
  registration_error?: { code: string } | null
  has_register_pin?: boolean
}

/**
 * `unregistered`: the owner has to finish the registration at Meta.
 * `activating`: registered by WABEK, Meta has not confirmed it yet.
 * `reconnecting`: a linked phone dropped out and is being reconnected.
 * Everything else is the stored status.
 */
export function numberState(n: NumberStateInput): string {
  if (n.instance_type !== 'wa_web' && isUnregistered(n.meta_status)) {
    return n.status === 'connected' && n.has_register_pin && !n.registration_error ? 'activating' : 'unregistered'
  }
  if (n.status === 'disconnected' && n.offline_since && !n.lost_notified_at) return 'reconnecting'
  return n.status
}

/** The number neither sends nor receives, and does not come back by itself. */
export const isOffline = (state: string | null | undefined) => !!state && !['connected', 'activating', 'reconnecting'].includes(state)
