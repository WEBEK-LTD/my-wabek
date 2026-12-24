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

/** Since when each service has not been fine: 'service → ISO time'. */
export type ServiceSince = Record<string, string>

function sinceOf(raw: unknown): ServiceSince {
  let v = raw
  if (typeof v === 'string') {
    try { v = JSON.parse(v) } catch { return {} }
  }
  const map = (v as { since?: unknown } | null)?.since
  if (!map || typeof map !== 'object' || Array.isArray(map)) return {}
  return Object.fromEntries(Object.entries(map).filter(([, at]) => typeof at === 'string' && Number.isFinite(Date.parse(at)))) as ServiceSince
}

/** The stored row → statuses and since when. A status from before this was noted counts from the row's last change. */
export function readServiceStatus(row: { value?: unknown; updated_at?: string | null } | null): { services: Record<string, ServiceStatus>; since: ServiceSince } {
  const services = parseServiceStatuses(row?.value)
  const noted = sinceOf(row?.value)
  const since: ServiceSince = {}
  for (const [key, status] of Object.entries(services)) {
    const at = noted[key] || row?.updated_at
    if (status !== 'operational' && at) since[key] = at
  }
  return { services, since }
}

/** What to store: a service that keeps its status keeps its time, a changed one starts now. */
export function nextServiceStatus(before: ReturnType<typeof readServiceStatus>, services: Record<string, ServiceStatus>, now: string) {
  const since: ServiceSince = {}
  for (const [key, status] of Object.entries(services)) {
    if (status === 'operational') continue
    since[key] = before.services[key] === status && before.since[key] ? before.since[key] : now
  }
  return { ...services, since }
}
