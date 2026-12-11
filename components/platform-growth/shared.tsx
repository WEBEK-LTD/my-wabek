// Shared UI helpers of the platform-growth pages. Feature pages pass their own
// `codes` map (error code → translated text) for feature-specific errors.
import toast from 'react-hot-toast'
import UpgradeWall from '@/components/UpgradeWall'
import { LoadError } from '@/components/analytics/LoadError'
import { apiError } from '@/components/analytics/format'
import { translate } from '@/lib/i18n-local'
import common from '@/locales/dashboard/platform-growth/common'

export { SectionHeader, ViewOnlyNote, IconTile } from '@/components/growth/shared'

type ErrBody = { code?: string; error?: string } | undefined
export const errBody = (e: unknown): ErrBody => (e as { response?: { data?: ErrBody } })?.response?.data
export const errStatus = (e: unknown): number | undefined => (e as { response?: { status?: number } })?.response?.status

export function isPlanError(e: unknown): boolean {
  return errStatus(e) === 403 && errBody(e)?.code === 'plan_feature'
}

const COMMON_CODES: Record<string, keyof typeof common.en> = {
  not_migrated: 'err_not_migrated', server_error: 'err_server_error', plan_feature: 'err_plan_feature',
  member_forbidden: 'err_member_forbidden', rate_limited: 'err_rate_limited',
}

const currentLang = () => (typeof document !== 'undefined' ? document.documentElement.lang || 'en' : 'en')

/** Translated error text: feature codes first, then shared codes, then the generic API error text. */
export function pgError(e: unknown, codes?: Record<string, string>, fallback?: string): string {
  const code = errBody(e)?.code
  if (code && codes?.[code]) return codes[code]
  if (code && COMMON_CODES[code]) return translate(common, currentLang(), COMMON_CODES[code])
  return apiError(e, fallback)
}

/** Upgrade wall for a plan error, the load error otherwise. */
export function PgLoadState({ error, feature, requiredPlan, onRetry, codes }: { error: unknown; feature: string; requiredPlan?: string; onRetry: () => void; codes?: Record<string, string> }) {
  if (isPlanError(error)) return <UpgradeWall feature={feature} requiredPlan={requiredPlan} />
  return <LoadError onRetry={onRetry} description={pgError(error, codes)} />
}

export function copyText(text: string, okMessage: string) {
  navigator.clipboard?.writeText(text).then(() => toast.success(okMessage), () => toast.error(text))
}
