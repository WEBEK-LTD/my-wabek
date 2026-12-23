// Shared pieces of the marketplace pages (account, partner, admin).
import { symbolOrder } from '@/lib/symbol-order'
import { useMemo } from 'react'
import {
  ChartBarIcon, ChatBubbleLeftRightIcon, CreditCardIcon, CubeIcon, MegaphoneIcon, RocketLaunchIcon, ShoppingBagIcon, UsersIcon,
} from '@heroicons/react/24/outline'
import { StarIcon } from '@heroicons/react/20/solid'
import { cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/platform-growth/marketplace'
import type { LangText, MktCategory, MktKind } from '@/lib/platform-growth/marketplace/core'

export type MktMsg = keyof typeof messages.en

export interface PublicApp {
  id: string; slug: string; kind: MktKind; category: MktCategory; name: string
  tagline: LangText; description: LangText; icon_url: string | null; website_url: string | null; privacy_url: string | null
  support_email: string | null; version: string; scopes: string[]; pricing_model: 'free' | 'one_time'; price: number; currency: string
  template_count: number; rating_avg: number; rating_count: number; installs_count: number; partner_name: string | null; updated_at: string
}

export const CATEGORY_ICONS: Record<MktCategory, React.ElementType> = {
  ecommerce: ShoppingBagIcon, crm: UsersIcon, marketing: MegaphoneIcon, support: ChatBubbleLeftRightIcon,
  productivity: RocketLaunchIcon, analytics: ChartBarIcon, payments: CreditCardIcon, other: CubeIcon,
}

/** The partner's icon (https only) or the category icon. */
export function AppIcon({ app, size = 'md' }: { app: Pick<PublicApp, 'icon_url' | 'category'>; size?: 'sm' | 'md' | 'lg' }) {
  const Icon = CATEGORY_ICONS[app.category] || CubeIcon
  const box = size === 'lg' ? 'h-16 w-16 rounded-2xl' : size === 'sm' ? 'h-9 w-9 rounded-xl' : 'h-12 w-12 rounded-2xl'
  const ic = size === 'lg' ? 'h-8 w-8' : size === 'sm' ? 'h-4 w-4' : 'h-6 w-6'
  if (app.icon_url && /^https:\/\//.test(app.icon_url)) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={app.icon_url} alt="" className={cn(box, 'shrink-0 border border-line-soft bg-surface object-cover')} loading="lazy" referrerPolicy="no-referrer" />
  }
  return <span className={cn(box, 'flex shrink-0 items-center justify-center bg-chip text-brand-ink')}><Icon className={ic} aria-hidden="true" /></span>
}

export function Stars({ value, className }: { value: number; className?: string }) {
  const { t } = useT(messages)
  const rounded = Math.round(value * 2) / 2
  return (
    <span className={cn('inline-flex items-center', className)} role="img" aria-label={t('star_n', { n: rounded })}>
      {[1, 2, 3, 4, 5].map(i => (
        <StarIcon key={i} className={cn('h-3.5 w-3.5', i <= Math.round(value) ? 'text-warning' : 'text-line')} aria-hidden="true" />
      ))}
    </span>
  )
}

export function StarInput({ value, onChange, disabled }: { value: number; onChange: (n: number) => void; disabled?: boolean }) {
  const { t } = useT(messages)
  return (
    <div role="radiogroup" aria-label={t('your_rating')} className="flex items-center gap-1">
      {[1, 2, 3, 4, 5].map(i => (
        <button key={i} type="button" role="radio" aria-checked={value === i} aria-label={t('star_n', { n: i })} disabled={disabled}
          onClick={() => onChange(i)}
          className="rounded-md p-0.5 transition hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-teal disabled:opacity-50">
          <StarIcon className={cn('h-7 w-7', i <= value ? 'text-warning' : 'text-line')} aria-hidden="true" />
        </button>
      ))}
    </div>
  )
}

/** Formatted price: "Free" / "$19.00 one-time". */
export function usePrice() {
  const { t, locale } = useT(messages)
  return (app: Pick<PublicApp, 'pricing_model' | 'price' | 'currency'>) => {
    if (app.pricing_model !== 'one_time') return t('free')
    let price: string
    try { price = symbolOrder(new Intl.NumberFormat(locale, { style: 'currency', currency: app.currency }).format(app.price)) } catch { price = `${app.price.toFixed(2)} ${app.currency}` }
    return t('one_time', { price })
  }
}

export function useMoney() {
  const { locale } = useT(messages)
  return (n: number | string | null | undefined, currency: string) => {
    const v = Number(n) || 0
    try { return symbolOrder(new Intl.NumberFormat(locale, { style: 'currency', currency }).format(v)) } catch { return `${v.toFixed(2)} ${currency}` }
  }
}

/** Error code → translated text for pgError(). */
export function useMktCodes(): Record<string, string> {
  const { t } = useT(messages)
  return useMemo(() => ({
    already_installed: t('err_already_installed'), plan_limit: t('err_plan_limit'), quick_reply_limit: t('err_quick_reply_limit'), consent_mismatch: t('err_consent_mismatch'),
    partner_unreachable: t('err_partner_unreachable'), payments_unavailable: t('err_payments_unavailable'),
    not_installed: t('err_not_installed'), app_not_found: t('err_app_not_found'), own_app: t('err_own_app'), checkout_failed: t('err_checkout_failed'),
    already_connected: t('err_already_connected'), reconnect_failed: t('err_reconnect_failed'), app_suspended: t('err_app_suspended'), already_paid: t('err_already_paid'),
  }), [t])
}

export function scopeLabel(t: (k: MktMsg) => string, scope: string): string {
  const k = `scope_${scope}` as MktMsg
  return (messages.en as Record<string, string>)[k] ? t(k) : scope
}
