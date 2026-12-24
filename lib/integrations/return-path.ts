/**
 * Where to go back to after signing in at another service: a page of the
 * dashboard, with a simple query ("?source=zoho"). Anything else → null.
 */
export function safeReturnPath(v: unknown): string | null {
  return typeof v === 'string' && v.length <= 200 && !v.includes('//') && /^\/dashboard\/[\w/-]*(\?[\w=&.-]*)?$/.test(v) ? v : null
}
