// Shared pieces of the commerce dashboard pages.
import React from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import { ArrowPathIcon, ChevronLeftIcon, ChevronRightIcon, LockClosedIcon, ShieldExclamationIcon, SparklesIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, Skeleton, cn, type Tone } from '@/components/ui'
import { translate, useT } from '@/lib/i18n-local'
import { currencyDecimals, formatMoney } from '@/lib/commerce/money'
import common from '@/locales/dashboard/commerce/common'
import errors from '@/locales/dashboard/commerce/errors'
import { failureReason } from '@/lib/message-logs/reasons'
import { sendErrorText } from '@/lib/send-error-text'

export interface CommerceAccessInfo {
  access: { commerce: boolean; priceLists: boolean; maxProducts: number; maxOrdersMonth: number }
  migrated: boolean
  counts: { products: number; orders: number; zones: number; providers: number }
  is_manager: boolean
}

/** /api/commerce/access (cached for the session). */
export function useCommerceAccess() {
  return useQuery<CommerceAccessInfo, { response?: { status?: number } }>('commerce-access', () => axios.get('/api/commerce/access').then(r => r.data), { staleTime: 60_000, retry: false })
}

/** Formats money in the UI language (Latin digits in Arabic). */
export function useMoney() {
  const { lang } = useT(common)
  return (amount: number | string | null | undefined, currency: string) => formatMoney(Number(amount) || 0, currency, lang)
}

/** `step` of an amount input: the smallest unit of the currency. */
export const moneyStep = (currency: string) => 10 ** -currencyDecimals(currency)

/** Text of a stored value (order source, payment method, provider): `<prefix>_<value>`, or the value itself when it is a new one. */
export function labelOf(tc: (k: keyof typeof common.en) => string, prefix: 'src' | 'pay' | 'prov', value: string): string {
  const key = `${prefix}_${value}` as keyof typeof common.en
  return key in common.en ? tc(key) : value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, ' ')
}

/** Why a form field was not accepted, in the UI language. */
export function fieldErr(field: string | undefined, fallback?: string): string | undefined {
  const key = `fe_${field}` as keyof typeof errors.en
  return key in errors.en ? translate(errors, document.documentElement.lang, key) : fallback
}

/** Error message of an axios error: in the UI language when the code is known, else the server's text, else the generic one. */
export function apiErr(e: unknown, fallback: string): string {
  const d = (e as { response?: { data?: { error?: string; code?: string } & Record<string, string | number> } })?.response?.data
  const key = (d?.code === 'outside_window' ? d.code : `err_${/^(woo|wix)_http_/.test(d?.code || '') ? 'store_bad_answer' : d?.code}`) as keyof typeof common.en
  if (key in common.en) return translate(common, document.documentElement.lang, key, d)
  const field = d?.code === 'invalid' && fieldErr(String(d.field))
  if (field) return field
  if (key in errors.en) return translate(errors, document.documentElement.lang, key as unknown as keyof typeof errors.en, d)
  // A WhatsApp send that failed.
  if (d?.code && !['unknown', 'meta_generic'].includes(failureReason(d.code, d.code))) return sendErrorText(d.code, document.documentElement.lang)
  return d?.error || fallback
}
export const apiCode = (e: unknown): string | undefined => (e as { response?: { data?: { code?: string } } })?.response?.data?.code

export const ORDER_TONE: Record<string, Tone> = {
  new: 'info', confirmed: 'brand', paid: 'success', shipped: 'violet', delivered: 'success', cancelled: 'danger', returned: 'warning',
}
export const PAY_TONE: Record<string, Tone> = {
  unpaid: 'neutral', pending: 'warning', partially_paid: 'warning', paid: 'success', refunded: 'violet', failed: 'danger',
}

export function OrderStatusBadge({ status, size }: { status: string; size?: 'sm' | 'md' }) {
  const { t } = useT(common)
  return <Badge tone={ORDER_TONE[status] || 'neutral'} dot size={size}>{t(`st_${status}` as keyof typeof common.en)}</Badge>
}

export function PaymentStatusBadge({ status, size }: { status: string; size?: 'sm' | 'md' }) {
  const { t } = useT(common)
  return <Badge tone={PAY_TONE[status] || 'neutral'} size={size}>{t(`ps_${status}` as keyof typeof common.en)}</Badge>
}

/**
 * Wraps a commerce page: loading skeleton, then the plan / migration / team
 * access states, then the page. (The layout already shows the upgrade wall when
 * the plan flag is off; this also covers a pending migration and team members
 * without the commerce section.)
 */
export function CommerceGate({ children, need = 'commerce' }: { children: (info: CommerceAccessInfo) => React.ReactNode; need?: 'commerce' | 'price_lists' }) {
  const { t } = useT(common)
  const { data, isLoading, error, refetch } = useCommerceAccess()
  if (isLoading) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <Skeleton className="h-16 w-full max-w-md" />
        <div className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-28" />)}</div>
        <Skeleton className="h-72 w-full" />
      </div>
    )
  }
  if (error?.response?.status === 403) return <GateCard icon={ShieldExclamationIcon} title={t('forbidden_title')} desc={t('forbidden_desc')} />
  if (error || !data) return <GateCard icon={ArrowPathIcon} title={t('error_generic')} desc="" action={<Button variant="secondary" icon={ArrowPathIcon} onClick={() => refetch()}>{t('open')}</Button>} />
  if (!data.access.commerce) return <GateCard icon={LockClosedIcon} title={t('locked_title')} desc={t('locked_desc')} action={<Button href="/dashboard/billing" icon={SparklesIcon}>{t('locked_cta')}</Button>} />
  if (need === 'price_lists' && !data.access.priceLists) return <GateCard icon={LockClosedIcon} title={t('business_title')} desc={t('business_desc')} action={<Button href="/dashboard/billing" icon={SparklesIcon}>{t('locked_cta')}</Button>} />
  if (!data.migrated) return <GateCard icon={ArrowPathIcon} title={t('migration_title')} desc={t('migration_desc')} />
  return <>{children(data)}</>
}

function GateCard({ icon: Icon, title, desc, action }: { icon: React.ElementType; title: string; desc: string; action?: React.ReactNode }) {
  return (
    <div className="flex min-h-[55vh] items-center justify-center py-8">
      <Card padding="lg" className="relative w-full max-w-lg overflow-hidden text-center">
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-24 bg-brand-gradient opacity-[0.12]" />
        <span className="relative mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-gradient text-[#04282C] shadow-glow"><Icon className="h-7 w-7" aria-hidden="true" /></span>
        <h2 className="relative text-xl font-bold text-ink">{title}</h2>
        {desc && <p className="relative mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted">{desc}</p>}
        {action && <div className="relative mt-6 flex justify-center">{action}</div>}
      </Card>
    </div>
  )
}

/** Chevrons that point the reading direction's way (previous / next). */
export const PrevIcon = (p: React.SVGProps<SVGSVGElement>) => <ChevronRightIcon {...p} className={cn(p.className, 'ltr:rotate-180')} />
export const NextIcon = (p: React.SVGProps<SVGSVGElement>) => <ChevronLeftIcon {...p} className={cn(p.className, 'ltr:rotate-180')} />

export function Pagination({ page, total, limit, onChange }: { page: number; total: number; limit: number; onChange: (p: number) => void }) {
  const { t, fmtNumber } = useT(common)
  const pages = Math.max(1, Math.ceil(total / limit))
  if (pages <= 1) return null
  return (
    <div className="flex items-center justify-between gap-3 border-t border-line-soft px-5 py-3 text-sm text-muted">
      <span className="tabular">{t('page_of', { page: fmtNumber(page), pages: fmtNumber(pages) })}</span>
      <div className="flex gap-2">
        <Button size="sm" variant="secondary" icon={PrevIcon} disabled={page <= 1} onClick={() => onChange(page - 1)}>{t('previous')}</Button>
        <Button size="sm" variant="secondary" iconEnd={NextIcon} disabled={page >= pages} onClick={() => onChange(page + 1)}>{t('next')}</Button>
      </div>
    </div>
  )
}

/** Thumbnail of a product (image or a neutral tile with an icon). */
export function ProductThumb({ src, alt, className }: { src?: string | null; alt: string; className?: string }) {
  const [broken, setBroken] = React.useState(false)
  if (!src || broken) {
    return (
      <span className={cn('flex shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink', className || 'h-10 w-10')} aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="h-1/2 w-1/2"><path strokeLinecap="round" strokeLinejoin="round" d="m21 7.5-9-5.25L3 7.5m18 0-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9" /></svg>
      </span>
    )
  }
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} loading="lazy" onError={() => setBroken(true)} className={cn('shrink-0 rounded-xl border border-line object-cover', className || 'h-10 w-10')} />
}
