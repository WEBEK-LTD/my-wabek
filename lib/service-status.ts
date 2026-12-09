// Shared by the service-status API and the pages that read it (no server deps).

export const SERVICE_STATUSES = ['operational', 'degraded', 'outage', 'maintenance'] as const
export type ServiceStatus = typeof SERVICE_STATUSES[number]

/**
 * The `service_status` setting is stored in system_settings.value (a text
 * column), so it is read back as a JSON string. Accepts the string or an
 * already-parsed object and keeps only `service → known status` pairs.
 */
export function parseServiceStatuses(raw: unknown): Record<string, ServiceStatus> {
  let v = raw
  if (typeof v === 'string') {
    try { v = JSON.parse(v) } catch { return {} }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
  const out: Record<string, ServiceStatus> = {}
  for (const [k, s] of Object.entries(v as Record<string, unknown>)) {
    if (typeof s === 'string' && (SERVICE_STATUSES as readonly string[]).includes(s)) out[k] = s as ServiceStatus
  }
  return out
}
