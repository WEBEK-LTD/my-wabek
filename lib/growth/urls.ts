/** Public base URL for customer links (quote, review, referral pages). */
export function publicBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_APP_URL || process.env.URL || 'https://waabek.com').replace(/\/+$/, '')
}
