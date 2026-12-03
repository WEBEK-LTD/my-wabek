// API error `code` → message in the UI language (client-side).
// Codes come from the settings / billing / team / reseller / white-label /
// support / notifications APIs (locales/dashboard/api-errors.ts).
import { translate } from '@/lib/i18n-local'
import dict from '@/locales/dashboard/api-errors'

type Body = { code?: unknown; limit?: unknown; max?: unknown } | null | undefined

export function apiCodeMessage(data: Body, lang: string): string | null {
  const code = typeof data?.code === 'string' ? data.code.toLowerCase() : ''
  if (!code || !Object.prototype.hasOwnProperty.call(dict.en, code)) return null
  const limit = Number(data?.limit)
  // A limit message without a usable number reads better as the generic plan text.
  if ((code === 'sub_account_limit' || code === 'team_limit') && !(limit > 0)) {
    return translate(dict, lang, code === 'team_limit' ? 'feature_not_in_plan' : 'sub_accounts_not_in_plan')
  }
  return translate(dict, lang, code as keyof typeof dict.en, {
    n: Number.isFinite(limit) ? limit : '',
    max: data?.max === undefined || data?.max === null ? '' : String(data.max),
  })
}
