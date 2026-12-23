// Time zones to choose from, and the zone of a device. No imports: used by pages and by the API.

export function timeZones(): string[] {
  try {
    const list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone')
    if (list?.length) return ['UTC', ...list.filter(z => z !== 'UTC')]
  } catch { /* old browsers */ }
  return ['UTC', 'Europe/Istanbul', 'Asia/Riyadh', 'Asia/Dubai', 'Africa/Cairo', 'Europe/Paris', 'Europe/London', 'America/New_York']
}

/** The zone of this browser; '' when it does not say. */
export function deviceTimeZone(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || '' } catch { return '' }
}

/** A posted zone that exists ("Asia/Riyadh"), else null. */
export function knownTimeZone(v: unknown): string | null {
  if (typeof v !== 'string' || !/^[A-Za-z][A-Za-z0-9_+/-]{1,63}$/.test(v)) return null
  try { new Intl.DateTimeFormat('en', { timeZone: v }); return v } catch { return null }
}
