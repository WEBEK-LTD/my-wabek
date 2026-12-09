// Small helpers shared by the public forms (/support, /status).

/** Same rule as the APIs (pages/api/status/contact.ts, subscribe.ts). */
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export const isValidEmail = (v: string) => EMAIL_RE.test(v.trim())

/** The `code` of an API error response (axios), or null. */
export function apiErrorCode(err: unknown): string | null {
  const data = (err as { response?: { data?: { code?: unknown } } })?.response?.data
  return typeof data?.code === 'string' ? data.code : null
}

/** HTTP status of an axios error, or null. */
export function apiErrorStatus(err: unknown): number | null {
  const s = (err as { response?: { status?: unknown } })?.response?.status
  return typeof s === 'number' ? s : null
}
