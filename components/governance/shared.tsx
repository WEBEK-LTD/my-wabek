// Shared bits of the governance pages: error copy, small display helpers.
import { useCallback } from 'react'
import { ComputerDesktopIcon, DevicePhoneMobileIcon, CommandLineIcon, Cog6ToothIcon, BuildingOffice2Icon } from '@heroicons/react/24/outline'
import { Badge } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import errors from '@/locales/dashboard/governance/errors'
import common from '@/locales/dashboard/governance/common'

type ErrKey = keyof typeof errors.en

/** Localized message for a failed governance API call. */
export function useGovError() {
  const { t, lang } = useT(errors)
  const { t: tc } = useT(common)
  return useCallback((e: unknown): string => {
    const data = (e as { response?: { data?: { code?: string; error?: string; invalid?: string } } })?.response?.data
    const code = String(data?.code || '') as ErrKey
    if (code && code in errors.en) return t(code, { value: data?.invalid || '' })
    if (lang === 'en' && data?.error) return data.error
    return tc('error')
  }, [t, tc, lang])
}

export function ViaBadge({ via }: { via: string }) {
  const { t } = useT(common)
  const Icon = via === 'api' ? CommandLineIcon : via === 'mobile' ? DevicePhoneMobileIcon : via === 'system' ? Cog6ToothIcon : via === 'agency' ? BuildingOffice2Icon : ComputerDesktopIcon
  const key = `via_${via}` as keyof typeof common.en
  return <Badge size="sm" tone={via === 'agency' ? 'violet' : via === 'api' ? 'info' : 'neutral'} icon={Icon}>{key in common.en ? t(key) : via}</Badge>
}

export function RoleBadge({ role }: { role: string }) {
  const { t } = useT(common)
  const key = `role_${role}` as keyof typeof common.en
  return <Badge size="sm" tone={role === 'owner' ? 'brand' : role === 'admin' ? 'violet' : 'neutral'}>{key in common.en ? t(key) : role}</Badge>
}

/** Bytes → "12.4 MB" with the page locale's digits. */
export function fmtBytes(n: number | null | undefined, fmtNumber: (n: number) => string): string {
  if (!n || n < 0) return '—'
  const units = ['B', 'KB', 'MB', 'GB']
  let v = n, i = 0
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
  return `${fmtNumber(Math.round(v * 10) / 10)} ${units[i]}`
}

/** Pager used by the audit and consent lists. */
export function Pager({ page, total, limit, onPage }: { page: number; total: number; limit: number; onPage: (p: number) => void }) {
  const { t } = useT(common)
  const pages = Math.max(1, Math.ceil(total / limit))
  if (pages <= 1) return null
  return (
    <div className="flex items-center justify-between gap-3 border-t border-line-soft px-5 py-3 text-sm text-muted sm:px-6">
      <button type="button" className="rounded-lg px-2 py-1 font-medium text-link disabled:opacity-40" disabled={page <= 1} onClick={() => onPage(page - 1)}>{t('previous')}</button>
      <span className="tabular">{t('page_of', { page, pages })}</span>
      <button type="button" className="rounded-lg px-2 py-1 font-medium text-link disabled:opacity-40" disabled={page >= pages} onClick={() => onPage(page + 1)}>{t('next')}</button>
    </div>
  )
}

/** Card section heading (no own padding, subtitle wraps instead of truncating). */
export function SectionHead({ title, subtitle, icon: Icon, action, className }: { title: React.ReactNode; subtitle?: React.ReactNode; icon?: React.ElementType; action?: React.ReactNode; className?: string }) {
  return (
    <div className={`flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between ${className || ''}`}>
      <div className="flex min-w-0 items-start gap-3">
        {Icon && <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-chip text-brand-ink"><Icon className="h-[18px] w-[18px]" aria-hidden="true" /></span>}
        <div className="min-w-0">
          <h2 className="text-[17px] font-semibold leading-snug text-ink">{title}</h2>
          {subtitle && <p className="mt-0.5 text-[13px] text-muted">{subtitle}</p>}
        </div>
      </div>
      {action && <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div>}
    </div>
  )
}
