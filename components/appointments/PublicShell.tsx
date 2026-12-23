// Standalone branded frame for the public CRM scheduling pages (booking,
// manage, queue, events). Accent colour = the account's brand_color.
import { symbolOrder } from '@/lib/symbol-order'
import React, { useEffect, useMemo } from 'react'
import Head from 'next/head'
import { ExclamationTriangleIcon, LinkSlashIcon, ArrowPathIcon } from '@heroicons/react/24/outline'
import { Button, Card, Skeleton, cn } from '@/components/ui'
import { useT, localeFor } from '@/lib/i18n-local'
import { LANGUAGES, isLangChosen, isLangCode, rememberLangChosen, setStoredLang, whenLangLoaded } from '@/lib/i18n'
import messages from '@/locales/public/appointments'

export interface PublicBusiness { name?: string | null; logo_url?: string | null; brand_color?: string | null; timezone?: string | null }

const HEX = /^#[0-9a-fA-F]{6}$/

/** Dark or white text on a hex background (WCAG relative luminance). */
export function onColor(hex: string): string {
  if (!HEX.test(hex)) return '#04282C'
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  const L = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
  return L > 0.36 ? '#04282C' : '#FFFFFF'
}

export function accentVars(color?: string | null): React.CSSProperties {
  const c = color && HEX.test(color) ? color : '#12B5BE'
  return { ['--accent' as string]: c, ['--on-accent' as string]: onColor(c) } as React.CSSProperties
}

/** Primary action in the business colour. */
export function AccentButton({ className, children, loading, disabled, type = 'button', ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { loading?: boolean }) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={cn(
        'inline-flex h-12 items-center justify-center gap-2 rounded-[14px] px-6 text-[15px] font-semibold shadow-card transition hover:brightness-105 active:brightness-95',
        'bg-[var(--accent)] text-[var(--on-accent)] disabled:pointer-events-none disabled:opacity-55',
        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]',
        className,
      )}
      {...rest}
    >
      {loading && <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" aria-hidden="true" />}
      {children}
    </button>
  )
}

export function AccentLink({ className, children, ...rest }: React.AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a
      className={cn('inline-flex h-12 items-center justify-center gap-2 rounded-[14px] bg-[var(--accent)] px-6 text-[15px] font-semibold text-[var(--on-accent)] shadow-card transition hover:text-[var(--on-accent)] hover:brightness-105', className)}
      {...rest}
    >
      {children}
    </a>
  )
}

/** Formatting helpers in the business time zone. */
export function usePublicFormat(tz?: string | null) {
  const { lang } = useT(messages)
  return useMemo(() => {
    const locale = localeFor(lang)
    const zone = tz || 'UTC'
    const make = (o: Intl.DateTimeFormatOptions) => { try { return new Intl.DateTimeFormat(locale, { ...o, timeZone: zone }) } catch { return new Intl.DateTimeFormat('en-GB', o) } }
    const time = make({ hour: '2-digit', minute: '2-digit' })
    const day = make({ weekday: 'long', day: 'numeric', month: 'long' })
    const full = make({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    const dayKeyFmt = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
    const wd = (o: Intl.DateTimeFormatOptions) => { try { return new Intl.DateTimeFormat(locale, { ...o, timeZone: 'UTC' }) } catch { return new Intl.DateTimeFormat('en-GB', { ...o, timeZone: 'UTC' }) } }
    const keyWeekday = wd({ weekday: 'short' })
    const keyDayNum = wd({ day: 'numeric' })
    const keyRange = wd({ day: 'numeric', month: 'long' })
    const keyLong = wd({ weekday: 'long', day: 'numeric', month: 'long' })
    const money = (amount: number, currency?: string | null) => {
      try { return symbolOrder(new Intl.NumberFormat(locale, { style: 'currency', currency: currency || 'USD' }).format(amount)) } catch { return `${amount} ${currency || ''}`.trim() }
    }
    const asDate = (k: string) => new Date(k + 'T12:00:00Z')
    return {
      time: (v: string | number | Date) => time.format(new Date(v)),
      day: (v: string | number | Date) => day.format(new Date(v)),
      full: (v: string | number | Date) => full.format(new Date(v)),
      /** "YYYY-MM-DD" of an instant in the business time zone. */
      dayKey: (v: string | number | Date) => dayKeyFmt.format(new Date(v)),
      /** Short day name for a narrow column; Arabic has no shorter form than the name without its article. */
      keyWeekday: (k: string) => { const n = keyWeekday.format(asDate(k)); return lang === 'ar' ? n.replace(/^ال/, '') : n },
      keyDayNum: (k: string) => keyDayNum.format(asDate(k)),
      /** "23 – 29 December" */
      keyRange: (a: string, b: string) => { try { return keyRange.formatRange(asDate(a), asDate(b)) } catch { return `${keyRange.format(asDate(a))} – ${keyRange.format(asDate(b))}` } },
      keyLong: (k: string) => keyLong.format(asDate(k)),
      money,
      number: (n: number) => new Intl.NumberFormat(locale).format(n),
    }
  }, [lang, tz])
}

export function addDaysKey(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

type MsgKey = keyof typeof messages.en
const CODE_KEYS: Record<string, MsgKey> = {
  slot_taken: 'err_slot_taken', invalid_phone: 'err_invalid_phone', invalid_fields: 'err_invalid_fields', closed: 'err_closed',
  full: 'err_full', payments_unavailable: 'err_payments_unavailable', payment_failed: 'err_payment_failed',
  not_changeable: 'err_not_changeable', too_soon: 'err_too_soon', outside_hours: 'err_outside_hours', invalid_time: 'err_slot_taken',
  service_not_found: 'err_generic', staff_not_found: 'err_slot_taken',
}

/** Error message for an API failure, in the visitor's language. */
export function usePublicError() {
  const { t } = useT(messages)
  return (e: unknown): string => {
    const r = (e as { response?: { status?: number; data?: { code?: string } } })?.response
    if (r?.status === 429) return t('err_rate')
    const k = r?.data?.code ? CODE_KEYS[r.data.code] : undefined
    return t(k || 'err_generic')
  }
}

/** The server refused the phone number (the message then belongs at the field). */
export function isPhoneError(e: unknown): boolean {
  const d = (e as { response?: { data?: { code?: string; fields?: string[] } } })?.response?.data
  return d?.code === 'invalid_phone' || !!d?.fields?.includes('phone')
}

/** The visitor's own ticket, remembered on this device only. */
export const ownTicket = {
  get(key: string): string | null { try { return window.localStorage.getItem(`wabek:${key}`) } catch { return null } },
  set(key: string, value: string) { try { window.localStorage.setItem(`wabek:${key}`, value) } catch { /* private mode */ } },
  forget(key: string) { try { window.localStorage.removeItem(`wabek:${key}`) } catch { /* private mode */ } },
}

export const httpStatus = (e: unknown) => (e as { response?: { status?: number } })?.response?.status

const switchLang = (code: string) => whenLangLoaded(code, () => {
  setStoredLang(code)
  window.dispatchEvent(new CustomEvent('langchange', { detail: code }))
})

/** The language the page's record is in (order, courier), until the visitor picks one. */
export function useRecordLang(code: string | null | undefined) {
  useEffect(() => { if (code && isLangCode(code) && !isLangChosen()) switchLang(code) }, [code])
}

function LanguageSwitch() {
  const { t, lang } = useT(messages)
  const change = (code: string) => { rememberLangChosen(); switchLang(code) }
  return (
    <label className="relative inline-flex items-center">
      <span className="sr-only">{t('language')}</span>
      <select
        value={lang}
        onChange={e => change(e.target.value)}
        className="h-9 cursor-pointer appearance-none rounded-full border border-line bg-surface px-3 text-[13px] font-medium text-ink outline-none transition hover:border-line-strong focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
      >
        {LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
      </select>
    </label>
  )
}

export function PublicShell({ business, title, children, wide }: { business?: PublicBusiness | null; title: string; children: React.ReactNode; wide?: boolean }) {
  const { t, lang, dir } = useT(messages)
  const name = business?.name || ''
  return (
    <div dir={dir} lang={lang} style={accentVars(business?.brand_color)} className="flex min-h-screen flex-col bg-canvas text-ink">
      <Head>
        <title>{name ? `${title} · ${name}` : title}</title>
        <meta name="robots" content="noindex" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-56 bg-[var(--accent)] opacity-[0.08]" />
      <header className="relative z-10 border-b border-line-soft bg-surface/80 backdrop-blur">
        <div className={cn('mx-auto flex h-16 items-center justify-between gap-3 px-4 sm:px-6', wide ? 'max-w-5xl' : 'max-w-3xl')}>
          <div className="flex min-w-0 items-center gap-3">
            {business?.logo_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={business.logo_url} alt="" className="h-10 w-10 shrink-0 rounded-xl border border-line-soft bg-surface object-contain" />
            ) : name ? (
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)] text-lg font-bold text-[var(--on-accent)]" aria-hidden="true">
                {name.trim().charAt(0).toUpperCase()}
              </span>
            ) : null}
            <span className="truncate text-[15px] font-semibold text-ink" dir="auto">{name}</span>
          </div>
          <LanguageSwitch />
        </div>
      </header>
      <main className={cn('relative z-10 mx-auto w-full flex-1 px-4 py-6 sm:px-6 sm:py-10', wide ? 'max-w-5xl' : 'max-w-3xl')}>{children}</main>
      <footer className="relative z-10 py-6 text-center text-xs text-muted">
        <a href="https://waabek.com" target="_blank" rel="noopener noreferrer" className="text-muted hover:text-ink">{t('powered_by')}</a>
      </footer>
    </div>
  )
}

export function PublicLoading() {
  const { t } = useT(messages)
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label={t('loading')}>
      <Skeleton className="h-8 w-2/3" />
      <Skeleton className="h-4 w-1/2" />
      <Card padding="lg"><Skeleton lines={4} /></Card>
      <Card padding="lg"><Skeleton lines={3} /></Card>
    </div>
  )
}

export function PublicNotice({ kind, title, desc, action }: { kind: 'not_found' | 'error' | 'info'; title?: string; desc?: string; action?: React.ReactNode }) {
  const { t } = useT(messages)
  const Icon = kind === 'not_found' ? LinkSlashIcon : ExclamationTriangleIcon
  return (
    <Card padding="lg" className="mx-auto flex max-w-md flex-col items-center gap-3 py-12 text-center">
      <span className={cn('flex h-14 w-14 items-center justify-center rounded-2xl', kind === 'error' ? 'bg-danger-bg text-danger' : 'bg-surface-3 text-muted')}>
        <Icon className="h-7 w-7" aria-hidden="true" />
      </span>
      <h1 className="text-lg font-semibold text-ink">{title || (kind === 'not_found' ? t('not_found_title') : t('error_title'))}</h1>
      <p className="max-w-sm text-sm leading-relaxed text-muted">{desc || (kind === 'not_found' ? t('not_found_desc') : t('error_desc'))}</p>
      {action}
    </Card>
  )
}

export function RetryButton({ onClick }: { onClick: () => void }) {
  const { t } = useT(messages)
  return <Button variant="secondary" icon={ArrowPathIcon} onClick={onClick} className="mt-2">{t('retry')}</Button>
}

export default PublicShell

// ── Date strip + time grid (booking and reschedule) ──────────────────────────

export interface PublicDaySlots { date: string; slots: { start: string; staff_id: string }[] }

export function SlotPicker({ days, loading, selectedDay, onSelectDay, selected, onSelect, onPrev, onNext, canPrev, tz }: {
  days: PublicDaySlots[]; loading: boolean; selectedDay: string | null; onSelectDay: (d: string) => void
  selected: string | null; onSelect: (slot: { start: string; staff_id: string }) => void
  onPrev: () => void; onNext: () => void; canPrev: boolean; tz: string
}) {
  const { t } = useT(messages)
  const f = usePublicFormat(tz)
  const day = days.find(d => d.date === selectedDay) || null
  const arrow = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink transition hover:border-line-strong disabled:opacity-40'
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-3">
        <button type="button" className={arrow} onClick={onPrev} disabled={!canPrev || loading} aria-label={t('prev_week')}>
          <span aria-hidden="true">‹</span>
        </button>
        <p className="min-w-0 flex-1 text-center text-sm font-semibold text-ink">{days.length ? f.keyRange(days[0].date, days[days.length - 1].date) : ''}</p>
        <div className="order-last grid w-full grid-cols-7 gap-1 sm:gap-1.5">
          {loading && !days.length ? Array.from({ length: 7 }, (_, i) => <Skeleton key={i} className="h-[68px] w-full rounded-xl" />) : days.map(d => {
            const active = d.date === selectedDay
            const has = d.slots.length > 0
            return (
              <button
                key={d.date} type="button" onClick={() => onSelectDay(d.date)} aria-pressed={active}
                className={cn(
                  'flex min-w-0 flex-col items-center gap-0.5 rounded-xl border px-0 py-2 text-center transition',
                  active ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)] shadow-card' : 'border-line bg-surface hover:border-line-strong',
                  !has && !active && 'opacity-50',
                )}
              >
                <span className={cn('max-w-full truncate text-[10px] font-medium uppercase sm:text-[11px]', active ? '' : 'text-muted')}>{f.keyWeekday(d.date)}</span>
                <span className="text-lg font-bold leading-none tabular-nums">{f.keyDayNum(d.date)}</span>
                <span aria-hidden="true" className={cn('mt-0.5 h-1.5 w-1.5 rounded-full', has ? (active ? 'bg-[var(--on-accent)]' : 'bg-[var(--accent)]') : 'bg-transparent')} />
              </button>
            )
          })}
        </div>
        <button type="button" className={arrow} onClick={onNext} disabled={loading} aria-label={t('next_week')}>
          <span aria-hidden="true">›</span>
        </button>
      </div>
      {day && <p className="text-sm font-semibold text-ink">{f.keyLong(day.date)}</p>}
      {loading ? (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-11 rounded-xl" />)}</div>
      ) : day && day.slots.length ? (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {day.slots.map(s => {
            const active = s.start === selected
            return (
              <button
                key={s.start} type="button" onClick={() => onSelect(s)} aria-pressed={active}
                className={cn('h-11 rounded-xl border text-sm font-semibold tabular-nums transition',
                  active ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--on-accent)] shadow-card' : 'border-line bg-surface text-ink hover:border-[var(--accent)]')}
              >
                {f.time(s.start)}
              </button>
            )
          })}
        </div>
      ) : (
        <p className="rounded-xl border border-dashed border-line-strong bg-surface-2 px-4 py-6 text-center text-sm text-muted">
          {days.some(d => d.slots.length) ? t('no_times_day') : t('no_times_week')}
        </p>
      )}
      <p className="text-xs text-muted">{t('tz_note', { tz })}</p>
    </div>
  )
}
