// The account's own words for the six fixed lifecycle stages (crm_settings.lifecycle_labels).
import { LIFECYCLE_STAGES } from '@/lib/crm/core'

export function sanitizeLifecycleLabels(raw: unknown): Record<string, string> {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out: Record<string, string> = {}
  for (const s of LIFECYCLE_STAGES) {
    const v = typeof src[s] === 'string' ? (src[s] as string).replace(/\s+/g, ' ').trim().slice(0, 40) : ''
    if (v) out[s] = v
  }
  return out
}
