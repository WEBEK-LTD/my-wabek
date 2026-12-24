// Public customer portal: /portal/:slug (#113). The account's customers sign
// in with their WhatsApp number + a code sent on WhatsApp, then see only
// their own orders, invoices, quotes, tickets, appointments, warranties,
// shared files, loyalty points and profile. Mobile first, LTR + RTL, light + dark.
import { symbolOrder } from '@/lib/symbol-order'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { GetServerSideProps } from 'next'
import Head from 'next/head'
import axios from 'axios'
import {
  ArrowDownTrayIcon, ArrowLeftIcon, ArrowRightOnRectangleIcon, ArrowTopRightOnSquareIcon, CalendarDaysIcon, ChatBubbleLeftRightIcon, CreditCardIcon,
  DocumentTextIcon, EnvelopeIcon, ExclamationTriangleIcon, FolderIcon, GiftIcon, HomeIcon, LifebuoyIcon, PlusIcon, ReceiptPercentIcon, ShieldCheckIcon,
  ShoppingBagIcon, UserCircleIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, Card, EmptyState, Field, Input, Skeleton, Switch, Textarea, cn, type Tone } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import { LANGUAGES, setStoredLang, whenLangLoaded } from '@/lib/i18n'
import messages from '@/locales/public/portal'
import { moneyTotals } from '@/lib/crm-qw/logic'
import { inkOn, maskPhone, type PortalSection, type SectionMap } from '@/lib/portal/core'

type M = typeof messages.en
type TFn = (k: keyof M, v?: Record<string, string | number>) => string

interface Branding {
  slug: string; business_name: string | null; logo_url: string | null; brand_color: string; welcome_text: string | null
  support_phone: string | null; support_email: string | null; default_language: string | null; sections: SectionMap; allow_ticket_create: boolean
}
interface Props { portal: Branding | null }

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>
interface Data {
  profile: { name: string | null; phone: string; email: string | null; opted_out: boolean } | null
  orders?: Row[]; invoices?: Row[]; quotes?: Row[]; tickets?: Row[]; appointments?: Row[]; warranties?: Row[]; files?: Row[]; loyalty?: Row | null
  privacy_email?: string | null
}
type View = 'home' | Exclude<PortalSection, 'profile'> | 'profile'

const NAV: { id: View; icon: React.ElementType; label: keyof M }[] = [
  { id: 'home', icon: HomeIcon, label: 'nav_home' },
  { id: 'orders', icon: ShoppingBagIcon, label: 'nav_orders' },
  { id: 'invoices', icon: ReceiptPercentIcon, label: 'nav_invoices' },
  { id: 'quotes', icon: DocumentTextIcon, label: 'nav_quotes' },
  { id: 'tickets', icon: LifebuoyIcon, label: 'nav_tickets' },
  { id: 'appointments', icon: CalendarDaysIcon, label: 'nav_appointments' },
  { id: 'warranties', icon: ShieldCheckIcon, label: 'nav_warranties' },
  { id: 'files', icon: FolderIcon, label: 'nav_files' },
  { id: 'loyalty', icon: GiftIcon, label: 'nav_loyalty' },
  { id: 'profile', icon: UserCircleIcon, label: 'nav_profile' },
]

const apiBase = (slug: string) => `/api/public/portal/${encodeURIComponent(slug)}`
const errCode = (e: unknown) => (e as { response?: { data?: { code?: string; attempts_left?: number; retry_after?: number } } })?.response?.data
const statusOf = (e: unknown) => (e as { response?: { status?: number } })?.response?.status

function useMoney() {
  const { locale } = useT(messages)
  return useCallback((v: number | null | undefined, cur: string | null | undefined) => {
    if (v === null || v === undefined) return '—'
    try { return symbolOrder(new Intl.NumberFormat(locale, { style: 'currency', currency: cur || 'USD', maximumFractionDigits: 2 }).format(v)) } catch { return `${v} ${cur || ''}` }
  }, [locale])
}

// ── Sign-in ──────────────────────────────────────────────────────────────────

function SignIn({ portal, onDone, notice }: { portal: Branding; onDone: () => void; notice: string | null }) {
  const { t } = useT(messages)
  const [step, setStep] = useState<'phone' | 'code'>('phone')
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(notice)
  const [cooldown, setCooldown] = useState(0)
  useEffect(() => {
    if (!cooldown) return
    const id = window.setTimeout(() => setCooldown(c => Math.max(0, c - 1)), 1000)
    return () => window.clearTimeout(id)
  }, [cooldown])
  const brand = portal.brand_color
  const ink = inkOn(brand)
  const explain = (e: unknown) => {
    const d = errCode(e)
    const m = Math.max(1, Math.ceil((d?.retry_after || 60) / 60))
    switch (d?.code) {
      case 'invalid_phone': return t('err_invalid_phone')
      case 'invalid_code': return typeof d.attempts_left === 'number' ? t('err_invalid_code', { n: d.attempts_left }) : t('err_invalid_code_plain')
      case 'locked': return t('err_locked', { m })
      case 'too_many_codes': return t('err_too_many_codes', { m })
      case 'rate_limited': return t('err_rate_limited')
      case 'unavailable': return t('err_unavailable')
      default: return t('err_generic')
    }
  }
  const send = async (e?: React.FormEvent) => {
    e?.preventDefault()
    const digits = phone.replace(/[^\d]/g, '')
    if (digits.length < 8 || digits.length > 15) { setError(t('err_invalid_phone')); return }
    setBusy(true); setError(null)
    try {
      await axios.post(`${apiBase(portal.slug)}/otp`, { phone })
      setStep('code'); setCode(''); setCooldown(60)
    } catch (err) { setError(explain(err)) } finally { setBusy(false) }
  }
  const verify = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!/^\d{6}$/.test(code)) { setError(t('err_invalid_code_plain')); return }
    setBusy(true); setError(null)
    try {
      await axios.post(`${apiBase(portal.slug)}/verify`, { phone, code })
      onDone()
    } catch (err) { setError(explain(err)) } finally { setBusy(false) }
  }
  const btn = { background: brand, color: ink }
  return (
    <Card padding="none" className="mx-auto w-full max-w-md overflow-hidden shadow-dropdown">
      <div className="flex flex-col gap-5 px-5 py-6 sm:px-7 sm:py-8">
        {step === 'phone' && portal.welcome_text && <p className="-mb-1 text-sm font-medium text-body" dir="auto">{portal.welcome_text}</p>}
        <div className="flex flex-col gap-1.5">
          <h1 className="text-xl font-bold text-ink">{step === 'phone' ? t('signin_title') : t('code_title')}</h1>
          <p className="text-sm leading-relaxed text-muted">
            {step === 'phone' ? t('signin_desc') : t('code_desc', { phone: phone.trim(), business: portal.business_name || '' })}
          </p>
        </div>
        {error && <p role="alert" className="rounded-xl bg-danger-bg px-3 py-2 text-sm text-danger">{error}</p>}
        {step === 'phone' ? (
          <form noValidate onSubmit={send} className="flex flex-col gap-4">
            <Field label={t('phone')} hint={t('phone_hint')} required>
              <Input type="tel" inputMode="tel" autoComplete="tel" dir="ltr" placeholder="+" value={phone} maxLength={24} autoFocus onChange={e => setPhone(e.target.value)} />
            </Field>
            <button type="submit" disabled={busy} style={btn}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-btn px-5 font-semibold shadow-card transition hover:brightness-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-teal disabled:opacity-60">
              <ChatBubbleLeftRightIcon className="h-5 w-5" aria-hidden="true" />{busy ? t('loading') : t('send_code')}
            </button>
          </form>
        ) : (
          <form noValidate onSubmit={verify} className="flex flex-col gap-4">
            <Field label={t('code')} required>
              <Input inputMode="numeric" autoComplete="one-time-code" dir="ltr" value={code} maxLength={6} autoFocus className="text-center font-mono text-2xl tracking-[0.5em]"
                onChange={e => setCode(e.target.value.replace(/[^\d]/g, '').slice(0, 6))} />
            </Field>
            <button type="submit" disabled={busy} style={btn}
              className="inline-flex h-11 items-center justify-center rounded-btn px-5 font-semibold shadow-card transition hover:brightness-105 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-teal disabled:opacity-60">
              {busy ? t('loading') : t('verify')}
            </button>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <button type="button" className="font-medium text-muted hover:text-ink" onClick={() => { setStep('phone'); setError(null) }}>{t('change_number')}</button>
              <button type="button" className="font-medium text-brand-ink disabled:text-muted" disabled={cooldown > 0 || busy} onClick={() => send()}>
                {cooldown > 0 ? t('resend_in', { s: cooldown }) : t('resend')}
              </button>
            </div>
          </form>
        )}
        <p className="flex items-center gap-2 text-xs text-muted"><ShieldCheckIcon className="h-4 w-4 shrink-0" aria-hidden="true" />{t('secure_note')}</p>
      </div>
    </Card>
  )
}

// ── Sections ─────────────────────────────────────────────────────────────────

const ORDER_TONE: Record<string, Tone> = { delivered: 'success', paid: 'success', shipped: 'info', confirmed: 'brand', cancelled: 'danger', returned: 'warning', new: 'neutral' }
const PAY_TONE: Record<string, Tone> = { paid: 'success', partially_paid: 'warning', unpaid: 'warning', pending: 'info', refunded: 'neutral', failed: 'danger' }
const TICKET_TONE: Record<string, Tone> = { open: 'brand', pending: 'warning', on_hold: 'neutral', resolved: 'success', closed: 'neutral' }
const APPT_TONE: Record<string, Tone> = { confirmed: 'success', pending: 'warning', pending_payment: 'warning', completed: 'neutral', cancelled: 'danger', no_show: 'danger' }
const QUOTE_TONE: Record<string, Tone> = { sent: 'warning', viewed: 'warning', accepted: 'success', declined: 'danger', expired: 'neutral' }
const label = (t: TFn, prefix: string, v: string) => { const k = `${prefix}${v}` as keyof M; const s = t(k); return s === k ? v : s }

function Empty({ icon, title, desc }: { icon: React.ElementType; title: string; desc: string }) {
  return <EmptyState variant="card" icon={icon} title={title} description={desc} />
}

function SectionTitle({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-bold text-ink">{children}</h2>{action}</div>
}

function Orders({ rows, brand }: { rows: Row[]; brand: string }) {
  const { t, fmtDate, fmtNumber } = useT(messages)
  const money = useMoney()
  if (!rows.length) return <Empty icon={ShoppingBagIcon} title={t('empty_orders')} desc={t('empty_orders_desc')} />
  return (
    <ul className="flex flex-col gap-3">
      {rows.map(o => (
        <li key={o.id}>
          <Card padding="none" className="overflow-hidden">
            <div className="flex flex-wrap items-start gap-3 px-4 py-4 sm:px-5">
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-ink">{t('order_n', { n: o.number ?? '—' })}</p>
                <p className="text-xs text-muted">{fmtDate(o.created_at)} · {(o.items.length === 1 ? t('items_one') : t('items_n', { n: fmtNumber(o.items.length) }))}</p>
              </div>
              <div className="text-end">
                <p className="font-bold tabular-nums text-ink">{money(o.total, o.currency)}</p>
                {o.amount_paid > 0 && o.amount_paid < o.total && <p className="text-xs text-muted">{t('paid_of', { paid: money(o.amount_paid, o.currency), total: money(o.total, o.currency) })}</p>}
              </div>
            </div>
            {o.items.length > 0 && (
              <ul className="border-t border-line-soft px-4 py-2 text-sm text-body sm:px-5">
                {o.items.slice(0, 5).map((i: Row, k: number) => (
                  <li key={k} className="flex justify-between gap-3 py-1"><span className="min-w-0 truncate" dir="auto">{fmtNumber(i.quantity)} × {i.name}</span><span className="shrink-0 tabular-nums text-muted">{money(i.line_total, o.currency)}</span></li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-center gap-2 border-t border-line-soft bg-surface-2 px-4 py-3 sm:px-5">
              <Badge size="sm" tone={ORDER_TONE[o.status] || 'neutral'}>{label(t, 'st_', o.status)}</Badge>
              <Badge size="sm" tone={PAY_TONE[o.payment_status] || 'neutral'}>{label(t, 'ps_', o.payment_status)}</Badge>
              {o.pay_url && (
                <a href={o.pay_url} target="_blank" rel="noopener noreferrer" style={{ background: brand, color: inkOn(brand) }}
                  className="ms-auto inline-flex h-9 items-center gap-1.5 rounded-btn px-4 text-sm font-semibold shadow-card hover:brightness-105">
                  <CreditCardIcon className="h-4 w-4" aria-hidden="true" />{t('pay_now')}
                </a>
              )}
            </div>
          </Card>
        </li>
      ))}
    </ul>
  )
}

function Invoices({ rows }: { rows: Row[] }) {
  const { t, fmtDate } = useT(messages)
  const money = useMoney()
  if (!rows.length) return <Empty icon={ReceiptPercentIcon} title={t('empty_invoices')} desc={t('empty_invoices_desc')} />
  return (
    <Card padding="none">
      <ul className="divide-y divide-line-soft">
        {rows.map(i => (
          <li key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-3.5 sm:px-5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink">{i.kind === 'invoice' ? <DocumentTextIcon className="h-5 w-5" aria-hidden="true" /> : <ReceiptPercentIcon className="h-5 w-5" aria-hidden="true" />}</span>
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-ink">{i.kind === 'invoice' ? t('invoice') : t('receipt')} {i.number ? <span className="font-mono text-sm text-muted" dir="ltr">{i.number}</span> : null}</p>
              <p className="text-xs text-muted">{fmtDate(i.date)} · {label(t, 'inv_', i.status)}</p>
            </div>
            <span className="font-semibold tabular-nums text-ink">{money(i.total, i.currency)}</span>
            {i.url && <Button href={i.url} external size="sm" variant="secondary" iconEnd={ArrowTopRightOnSquareIcon}>{t('view')}</Button>}
          </li>
        ))}
      </ul>
    </Card>
  )
}

function Quotes({ rows }: { rows: Row[] }) {
  const { t, fmtDate } = useT(messages)
  const money = useMoney()
  if (!rows.length) return <Empty icon={DocumentTextIcon} title={t('empty_quotes')} desc={t('empty_quotes_desc')} />
  return (
    <Card padding="none">
      <ul className="divide-y divide-line-soft">
        {rows.map(q => (
          <li key={q.id} className="flex flex-wrap items-center gap-3 px-4 py-3.5 sm:px-5">
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-ink" dir="auto">{q.title || t('quote', { n: q.number || '' })}</p>
              <p className="text-xs text-muted"><span dir="ltr">{q.number}</span>{q.valid_until ? ` · ${t('valid_until', { d: fmtDate(`${q.valid_until}T12:00:00`) })}` : ''}</p>
            </div>
            <Badge size="sm" tone={QUOTE_TONE[q.status] || 'neutral'}>{label(t, 'q_', q.status)}</Badge>
            <span className="font-semibold tabular-nums text-ink">{money(q.total, q.currency)}</span>
            {q.url && <Button href={q.url} external size="sm" variant="secondary" iconEnd={ArrowTopRightOnSquareIcon}>{t('view_quote')}</Button>}
          </li>
        ))}
      </ul>
    </Card>
  )
}

function TicketThread({ slug, id, business, onBack, onChanged }: { slug: string; id: string; business: string; onBack: () => void; onChanged: () => void }) {
  const { t, fmtDateTime } = useT(messages)
  const [data, setData] = useState<{ ticket: Row; messages: Row[] } | null>(null)
  const [error, setError] = useState(false)
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [sendError, setSendError] = useState<'rate_limited' | 'generic' | null>(null)
  const load = useCallback(() => {
    setError(false)
    axios.get(`${apiBase(slug)}/tickets/${id}`).then(r => setData(r.data)).catch(() => setError(true))
  }, [slug, id])
  useEffect(load, [load])
  const send = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!body.trim()) return
    setBusy(true); setSendError(null)
    try { const r = await axios.post(`${apiBase(slug)}/tickets/${id}`, { body }); setData(r.data); setBody(''); onChanged() } catch (err) {
      const code = errCode(err)?.code
      // Closed in the meantime: the thread shows it, with what to do.
      if (code === 'closed') load()
      else setSendError(code === 'rate_limited' ? 'rate_limited' : 'generic')
    } finally { setBusy(false) }
  }
  return (
    <div className="flex flex-col gap-4">
      <button type="button" onClick={onBack} className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-muted hover:text-ink">
        <ArrowLeftIcon className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />{t('back')}
      </button>
      {error && !data ? <Card><p className="text-sm text-danger">{t('err_generic')}</p><Button className="mt-3" size="sm" variant="secondary" onClick={load}>{t('retry')}</Button></Card>
        : !data ? <Card><Skeleton lines={5} /></Card> : (
          <>
            <SectionTitle action={<Badge tone={TICKET_TONE[data.ticket.status] || 'neutral'}>{label(t, 't_', data.ticket.status)}</Badge>}>
              <span dir="auto">{data.ticket.subject}</span>
            </SectionTitle>
            <p className="-mt-2 text-xs text-muted">{t('ticket_n', { n: data.ticket.number ?? '' })} · {fmtDateTime(data.ticket.created_at)}</p>
            <ol className="flex flex-col gap-3">
              {data.ticket.description && (
                <li className="ms-auto max-w-[85%] rounded-2xl rounded-ee-md bg-chip px-4 py-3 text-sm text-ink">
                  <p className="whitespace-pre-wrap" dir="auto">{data.ticket.description}</p>
                  <p className="mt-1 text-[11px] text-muted">{t('you')}</p>
                </li>
              )}
              {data.messages.map(m => (
                <li key={m.id} className={cn('max-w-[85%] rounded-2xl px-4 py-3 text-sm', m.from === 'customer' ? 'ms-auto rounded-ee-md bg-chip text-ink' : 'me-auto rounded-es-md border border-line bg-surface text-ink')}>
                  <p className="whitespace-pre-wrap" dir="auto">{m.body}</p>
                  <p className="mt-1 text-[11px] text-muted">{m.from === 'customer' ? t('you') : business} · {fmtDateTime(m.created_at)}</p>
                </li>
              ))}
            </ol>
            {data.ticket.status === 'closed' ? <p className="rounded-xl bg-surface-2 px-3 py-2 text-sm text-muted">{t('closed_note')}</p> : (
              <form onSubmit={send} className="flex flex-col gap-2">
                <Textarea rows={3} maxLength={5000} value={body} placeholder={t('reply_ph')} aria-label={t('reply_ph')} onChange={e => setBody(e.target.value)} dir="auto" />
                {sendError && <p role="alert" className="rounded-xl bg-danger-bg px-3 py-2 text-sm text-danger">{t(sendError === 'rate_limited' ? 'err_rate_limited' : 'err_not_sent')}</p>}
                <div className="flex justify-end"><Button type="submit" loading={busy} disabled={!body.trim()}>{t('reply')}</Button></div>
              </form>
            )}
          </>
        )}
    </div>
  )
}

function Tickets({ slug, rows, canCreate, business, onChanged }: { slug: string; rows: Row[]; canCreate: boolean; business: string; onChanged: () => void }) {
  const { t, fmtDate } = useT(messages)
  const [open, setOpen] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [form, setForm] = useState({ subject: '', description: '' })
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  if (open) return <TicketThread slug={slug} id={open} business={business} onBack={() => setOpen(null)} onChanged={onChanged} />
  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form.subject.trim()) return
    setBusy(true); setErr(null)
    try {
      const r = await axios.post(`${apiBase(slug)}/tickets`, form)
      setCreating(false); setForm({ subject: '', description: '' }); onChanged(); setOpen(r.data.ticket.id)
    } catch (e2) { setErr(errCode(e2)?.code === 'rate_limited' ? t('err_rate_limited') : t('err_generic')) } finally { setBusy(false) }
  }
  return (
    <div className="flex flex-col gap-4">
      {canCreate && !creating && <div className="flex justify-end"><Button icon={PlusIcon} onClick={() => setCreating(true)}>{t('new_ticket')}</Button></div>}
      {creating && (
        <Card>
          <form noValidate onSubmit={create} className="flex flex-col gap-4">
            <Field label={t('subject')} required><Input value={form.subject} maxLength={200} autoFocus onChange={e => setForm(f => ({ ...f, subject: e.target.value }))} dir="auto" /></Field>
            <Field label={t('describe')}><Textarea rows={4} maxLength={5000} value={form.description} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} dir="auto" /></Field>
            {err && <p role="alert" className="text-sm text-danger">{err}</p>}
            <div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => setCreating(false)}>{t('cancel')}</Button><Button type="submit" loading={busy} disabled={!form.subject.trim()}>{t('submit')}</Button></div>
          </form>
        </Card>
      )}
      {!rows.length && !creating ? <Empty icon={LifebuoyIcon} title={t('empty_tickets')} desc={t('empty_tickets_desc')} /> : rows.length > 0 && (
        <Card padding="none">
          <ul className="divide-y divide-line-soft">
            {rows.map(tk => (
              <li key={tk.id}>
                <button type="button" onClick={() => setOpen(tk.id)} className="flex w-full items-center gap-3 px-4 py-3.5 text-start hover:bg-surface-2 sm:px-5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-ink" dir="auto">{tk.subject}</p>
                    <p className="text-xs text-muted">{t('ticket_n', { n: tk.number ?? '' })} · {fmtDate(tk.updated_at || tk.created_at)}</p>
                  </div>
                  <Badge size="sm" tone={TICKET_TONE[tk.status] || 'neutral'}>{label(t, 't_', tk.status)}</Badge>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}

function Appointments({ rows }: { rows: Row[] }) {
  const { t, fmtDate, fmtTime, locale } = useT(messages)
  if (!rows.length) return <Empty icon={CalendarDaysIcon} title={t('empty_appointments')} desc={t('empty_appointments_desc')} />
  const now = Date.now()
  const upcoming = rows.filter(a => Date.parse(a.starts_at) >= now && !['cancelled', 'completed', 'no_show'].includes(a.status)).sort((a, b) => a.starts_at.localeCompare(b.starts_at))
  const past = rows.filter(a => !upcoming.includes(a))
  const item = (a: Row, live: boolean) => (
    <li key={a.id} className="flex flex-wrap items-center gap-3 px-4 py-3.5 sm:px-5">
      <div className="flex w-14 shrink-0 flex-col items-center rounded-xl bg-chip py-1.5 text-brand-ink">
        <span className="text-[11px] font-semibold uppercase">{new Intl.DateTimeFormat(locale, { month: 'short' }).format(new Date(a.starts_at))}</span>
        <span className="text-lg font-bold leading-none">{new Intl.DateTimeFormat(locale, { day: 'numeric' }).format(new Date(a.starts_at))}</span>
      </div>
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-ink" dir="auto">{a.service || fmtDate(a.starts_at)}</p>
        <p className="text-xs text-muted">{fmtDate(a.starts_at)} · {fmtTime(a.starts_at)}{a.staff ? ` · ${t('with_staff', { name: a.staff })}` : ''}</p>
      </div>
      <Badge size="sm" tone={APPT_TONE[a.status] || 'neutral'}>{label(t, 'a_', a.status)}</Badge>
      {live && a.manage_url && <Button href={a.manage_url} external size="sm" variant="secondary">{t('manage_booking')}</Button>}
    </li>
  )
  return (
    <div className="flex flex-col gap-5">
      {upcoming.length > 0 && <section className="flex flex-col gap-2"><h3 className="eyebrow">{t('upcoming')}</h3><Card padding="none"><ul className="divide-y divide-line-soft">{upcoming.map(a => item(a, true))}</ul></Card></section>}
      {past.length > 0 && <section className="flex flex-col gap-2"><h3 className="eyebrow">{t('past')}</h3><Card padding="none"><ul className="divide-y divide-line-soft">{past.map(a => item(a, false))}</ul></Card></section>}
    </div>
  )
}

function Warranties({ rows }: { rows: Row[] }) {
  const { t, fmtDate } = useT(messages)
  if (!rows.length) return <Empty icon={ShieldCheckIcon} title={t('empty_warranties')} desc={t('empty_warranties_desc')} />
  const today = new Date().toISOString().slice(0, 10)
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {rows.map(w => {
        const active = !w.expires_on || w.expires_on >= today
        return (
          <Card key={w.id} className="flex flex-col gap-2">
            <div className="flex items-start justify-between gap-2"><p className="font-semibold text-ink" dir="auto">{w.product_name}</p><Badge size="sm" tone={active ? 'success' : 'neutral'}>{active ? t('w_active') : t('w_expired')}</Badge></div>
            {w.serial_number && <p className="font-mono text-xs text-muted" dir="ltr">{t('serial', { s: w.serial_number })}</p>}
            {w.expires_on && <p className="text-sm text-body">{active ? t('expires_on', { d: fmtDate(`${w.expires_on}T12:00:00`) }) : t('expired_on', { d: fmtDate(`${w.expires_on}T12:00:00`) })}</p>}
          </Card>
        )
      })}
    </div>
  )
}

function Files({ slug, rows }: { slug: string; rows: Row[] }) {
  const { t, fmtDate, fmtNumber } = useT(messages)
  if (!rows.length) return <Empty icon={FolderIcon} title={t('empty_files')} desc={t('empty_files_desc')} />
  const size = (b: number) => (b > 1048576 ? `${fmtNumber(Math.round(b / 104857.6) / 10)} MB` : `${fmtNumber(Math.max(1, Math.round(b / 1024)))} KB`)
  return (
    <Card padding="none">
      <ul className="divide-y divide-line-soft">
        {rows.map(f => (
          <li key={f.id} className="flex items-center gap-3 px-4 py-3.5 sm:px-5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink"><DocumentTextIcon className="h-5 w-5" aria-hidden="true" /></span>
            <div className="min-w-0 flex-1"><p className="truncate font-medium text-ink" dir="auto">{f.name}</p><p className="text-xs text-muted">{fmtDate(f.created_at)} · {size(f.size_bytes)}</p></div>
            <a href={`${apiBase(slug)}/files/${f.id}`} className="inline-flex h-9 items-center gap-1.5 rounded-btn border border-line px-3 text-sm font-medium text-ink hover:bg-surface-2" aria-label={`${t('download')}: ${f.name}`}>
              <ArrowDownTrayIcon className="h-4 w-4" aria-hidden="true" /><span className="hidden sm:inline">{t('download')}</span>
            </a>
          </li>
        ))}
      </ul>
    </Card>
  )
}

function Loyalty({ data, brand }: { data: Row | null | undefined; brand: string }) {
  const { t, fmtNumber, fmtDate } = useT(messages)
  if (!data) return <Empty icon={GiftIcon} title={t('empty_points')} desc={t('empty_points_desc')} />
  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-panel p-6 shadow-card" style={{ background: brand, color: inkOn(brand) }}>
        <p className="text-sm font-medium opacity-80">{t('points_label')}</p>
        <p className="mt-1 text-4xl font-bold tabular-nums">{fmtNumber(data.points_balance)}</p>
        <p className="mt-1 text-sm opacity-80">{t('lifetime', { n: fmtNumber(data.lifetime_points) })}</p>
      </div>
      {data.recent?.length > 0 && (
        <Card padding="none">
          <h3 className="eyebrow px-4 pt-4 sm:px-5">{t('recent_points')}</h3>
          <ul className="mt-2 divide-y divide-line-soft">
            {data.recent.map((r: Row, i: number) => (
              <li key={i} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                <div className="min-w-0 flex-1"><p className="text-sm font-medium text-ink">{label(t, 'lk_', r.type)}</p><p className="text-xs text-muted">{fmtDate(r.created_at)}</p></div>
                <span className={cn('font-semibold tabular-nums', r.points >= 0 ? 'text-success' : 'text-danger')} dir="ltr">{r.points >= 0 ? '+' : ''}{fmtNumber(r.points)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}

function Profile({ slug, data, privacyEmail, onSaved }: { slug: string; data: Data['profile']; privacyEmail?: string | null; onSaved: (p: Data['profile']) => void }) {
  const { t } = useT(messages)
  const [f, setF] = useState({ name: data?.name || '', email: data?.email || '' })
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  if (!data) return null
  const save = async (body: Record<string, unknown>) => {
    setBusy(true); setMsg(null)
    try { const r = await axios.patch(`${apiBase(slug)}/profile`, body); onSaved(r.data.profile); setMsg({ ok: true, text: t('saved') }) } catch { setMsg({ ok: false, text: t('err_generic') }) } finally { setBusy(false) }
  }
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <form noValidate className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); void save({ name: f.name, email: f.email }) }}>
          <h3 className="font-semibold text-ink">{t('profile_title')}</h3>
          <Field label={t('name')}><Input value={f.name} maxLength={120} autoComplete="name" onChange={e => setF(x => ({ ...x, name: e.target.value }))} dir="auto" /></Field>
          <Field label={t('email')}><Input type="email" dir="ltr" autoComplete="email" value={f.email} maxLength={200} onChange={e => setF(x => ({ ...x, email: e.target.value }))} /></Field>
          <Field label={t('phone_ro')}><Input dir="ltr" value={maskPhone(data.phone)} readOnly disabled /></Field>
          {msg && <p role="status" className={cn('text-sm', msg.ok ? 'text-success' : 'text-danger')}>{msg.text}</p>}
          <div className="flex justify-end"><Button type="submit" loading={busy} disabled={!f.name.trim()}>{t('save')}</Button></div>
        </form>
      </Card>
      <Card className="flex flex-col gap-3">
        <h3 className="font-semibold text-ink">{t('consent_title')}</h3>
        <Switch checked={!data.opted_out} disabled={busy} onChange={v => void save({ marketing: v })} label={t('consent_marketing')} description={t('consent_desc')} />
        {privacyEmail && <p className="border-t border-line-soft pt-3 text-sm text-muted">{t('privacy_contact')} <a dir="ltr" href={`mailto:${privacyEmail}`} className="font-medium text-link hover:text-link-hover">{privacyEmail}</a></p>}
      </Card>
    </div>
  )
}

function Home({ data, sections, brand, go }: { data: Data; sections: SectionMap; brand: string; go: (v: View) => void }) {
  const { t, fmtNumber, fmtDate, fmtTime } = useT(messages)
  const money = useMoney()
  const openOrders = (data.orders || []).filter(o => !['delivered', 'cancelled', 'returned'].includes(o.status))
  const toPay = (data.orders || []).filter(o => o.pay_url)
  const owed = moneyTotals(toPay.map(o => ({ currency: o.currency, amount: o.total - o.amount_paid })))
  const openTickets = (data.tickets || []).filter(x => !['resolved', 'closed'].includes(x.status))
  const next = (data.appointments || []).filter(a => Date.parse(a.starts_at) >= Date.now() && ['pending', 'confirmed', 'pending_payment'].includes(a.status)).sort((a, b) => a.starts_at.localeCompare(b.starts_at))[0]
  const tiles: { show: boolean; icon: React.ElementType; label: string; value: string; view: View }[] = [
    { show: sections.orders, icon: ShoppingBagIcon, label: t('sum_orders'), value: fmtNumber(openOrders.length), view: 'orders' },
    { show: sections.orders, icon: CreditCardIcon, label: t('sum_to_pay'), value: owed.length ? owed.map(m => money(m.amount, m.currency)).join(' + ') : t('none'), view: 'orders' },
    { show: sections.tickets, icon: LifebuoyIcon, label: t('sum_tickets'), value: fmtNumber(openTickets.length), view: 'tickets' },
    { show: sections.appointments, icon: CalendarDaysIcon, label: t('sum_next'), value: next ? `${fmtDate(next.starts_at)} · ${fmtTime(next.starts_at)}` : t('none'), view: 'appointments' },
    { show: sections.loyalty, icon: GiftIcon, label: t('points_label'), value: fmtNumber(data.loyalty?.points_balance ?? 0), view: 'loyalty' },
  ]
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        {tiles.filter(x => x.show).map((x, i) => (
          <button key={i} type="button" onClick={() => go(x.view)} className="flex flex-col items-start gap-2 rounded-panel border border-line bg-surface p-4 text-start shadow-card transition hover:border-line-strong">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl" style={{ background: `${brand}22`, color: 'inherit' }}><x.icon className="h-5 w-5 text-ink" aria-hidden="true" /></span>
            <span className="text-xs font-medium text-muted">{x.label}</span>
            <span className="text-lg font-bold text-ink">{x.value}</span>
          </button>
        ))}
      </div>
      {toPay.length > 0 && <><SectionTitle>{t('nav_orders')}</SectionTitle><Orders rows={toPay.slice(0, 3)} brand={brand} /></>}
    </div>
  )
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function PortalPage({ portal }: Props) {
  const { t, lang, dir } = useT(messages)
  const [data, setData] = useState<Data | null>(null)
  const [state, setState] = useState<'loading' | 'signed_out' | 'ready' | 'error'>('loading')
  const [notice, setNotice] = useState<string | null>(null)
  const [view, setView] = useState<View>('home')

  const changeLang = (code: string) => whenLangLoaded(code, () => {
    setStoredLang(code)
    window.dispatchEvent(new CustomEvent('langchange', { detail: code }))
  })
  useEffect(() => {
    if (!portal?.default_language) return
    let stored: string | null = null
    try { stored = localStorage.getItem('wabek_lang') } catch { /* blocked */ }
    if (!stored && portal.default_language !== lang) changeLang(portal.default_language)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portal?.default_language])

  // Another language must not load the page again: the code step and a reply being written would be lost.
  const text = useRef(t)
  text.current = t
  const load = useCallback(async (quiet = false) => {
    if (!portal) return
    if (!quiet) setState('loading')
    try {
      const r = await axios.get(`${apiBase(portal.slug)}/me`)
      setData(r.data); setState('ready')
    } catch (e) {
      if (statusOf(e) === 401) { if (quiet) setNotice(text.current('err_signed_out')); setData(null); setState('signed_out') } else setState('error')
    }
  }, [portal])
  useEffect(() => { void load() }, [load])

  const sections = portal?.sections
  const nav = useMemo(() => NAV.filter(n => n.id === 'home' || (sections && sections[n.id as PortalSection])), [sections])
  const brand = portal?.brand_color || '#12B5BE'
  const ink = inkOn(brand)
  const signOut = async () => {
    try { await axios.post(`${apiBase(portal!.slug)}/logout`) } catch { /* already out */ }
    setData(null); setView('home'); setState('signed_out')
  }
  const title = portal ? (portal.business_name || t('signin_title')) : t('not_found_title')

  return (
    <div dir={dir} lang={lang} className="min-h-screen bg-surface-2 text-ink">
      <Head>
        <title>{title}</title>
        <meta name="robots" content="noindex" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="theme-color" content={brand} />
      </Head>
      <div className={state === 'ready' ? 'h-[88px]' : 'h-40 sm:h-48'} style={{ background: `linear-gradient(135deg, ${brand}, ${brand}cc)` }} aria-hidden="true" />
      <div className={cn('mx-auto w-full max-w-5xl px-4 pb-12 sm:px-6', state === 'ready' ? '-mt-[76px]' : '-mt-36 sm:-mt-40')}>
        <header className={cn('flex items-center gap-3', state === 'ready' ? 'mb-7' : 'mb-6')} style={{ color: ink }}>
          {portal && (
            <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-white/90 text-lg font-bold text-[#04282C] shadow-card">
              {portal.logo_url ? <img src={portal.logo_url} alt="" className="h-full w-full object-cover" /> : (portal.business_name || '·').trim().charAt(0).toUpperCase()}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-lg font-bold" dir="auto">{portal?.business_name || ''}</p>
            {state === 'ready' && data?.profile && <p className="truncate text-sm opacity-80" dir="auto">{data.profile.name ? t('hello', { name: data.profile.name }) : t('hello_plain')}</p>}
          </div>
          <label className="sr-only" htmlFor="p-lang">{t('language')}</label>
          <select id="p-lang" value={lang} onChange={e => changeLang(e.target.value)}
            className="rounded-full border border-white/40 bg-white/85 px-3 py-1 text-xs font-medium text-[#04282C] backdrop-blur">
            {LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
          </select>
          {state === 'ready' && (
            <button type="button" onClick={signOut} title={t('sign_out')} aria-label={t('sign_out')}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-white/85 text-[#04282C] backdrop-blur hover:bg-white">
              <ArrowRightOnRectangleIcon className="h-5 w-5 rtl:rotate-180" aria-hidden="true" />
            </button>
          )}
        </header>

        {!portal ? (
          <Card className="mx-auto flex max-w-md flex-col items-center gap-3 px-6 py-12 text-center">
            <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-warning-bg text-warning"><ExclamationTriangleIcon className="h-7 w-7" aria-hidden="true" /></span>
            <h1 className="text-xl font-bold">{t('not_found_title')}</h1>
            <p className="text-sm text-muted">{t('not_found_body')}</p>
          </Card>
        ) : state === 'loading' ? (
          <Card className="mx-auto max-w-md" aria-busy="true"><Skeleton lines={5} /></Card>
        ) : state === 'error' ? (
          <Card className="mx-auto flex max-w-md flex-col items-center gap-3 py-10 text-center">
            <p className="text-sm text-danger">{t('err_generic')}</p>
            <Button variant="secondary" onClick={() => load()}>{t('retry')}</Button>
          </Card>
        ) : state === 'signed_out' ? (
          <>
            <SignIn portal={portal} notice={notice} onDone={() => { setNotice(null); void load() }} />
          </>
        ) : data && (
          <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
            <nav aria-label={portal.business_name || ''} className="-mx-4 overflow-x-auto px-4 lg:mx-0 lg:w-56 lg:shrink-0 lg:overflow-visible lg:px-0">
              <ul className="flex gap-2 lg:flex-col lg:gap-1 lg:rounded-panel lg:border lg:border-line lg:bg-surface lg:p-2 lg:shadow-card">
                {nav.map(n => (
                  <li key={n.id}>
                    <button type="button" onClick={() => setView(n.id)} aria-current={view === n.id ? 'page' : undefined}
                      className={cn('flex w-full items-center gap-2 whitespace-nowrap rounded-full border px-3.5 py-2 text-sm font-medium transition lg:rounded-xl lg:border-0',
                        view === n.id ? 'border-transparent shadow-card lg:shadow-none' : 'border-line bg-surface text-body hover:text-ink lg:bg-transparent lg:hover:bg-surface-2')}
                      style={view === n.id ? { background: brand, color: ink } : undefined}>
                      <n.icon className="h-4 w-4 shrink-0" aria-hidden="true" />{t(n.label)}
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
            <main className="flex min-w-0 flex-1 flex-col gap-4">
              {view !== 'home' && view !== 'tickets' && <SectionTitle>{t(NAV.find(n => n.id === view)!.label)}</SectionTitle>}
              {view === 'tickets' && <SectionTitle>{t('nav_tickets')}</SectionTitle>}
              {view === 'home' && <Home data={data} sections={portal.sections} brand={brand} go={setView} />}
              {view === 'orders' && <Orders rows={data.orders || []} brand={brand} />}
              {view === 'invoices' && <Invoices rows={data.invoices || []} />}
              {view === 'quotes' && <Quotes rows={data.quotes || []} />}
              {view === 'tickets' && <Tickets slug={portal.slug} rows={data.tickets || []} canCreate={portal.allow_ticket_create} business={portal.business_name || ''} onChanged={() => load(true)} />}
              {view === 'appointments' && <Appointments rows={data.appointments || []} />}
              {view === 'warranties' && <Warranties rows={data.warranties || []} />}
              {view === 'files' && <Files slug={portal.slug} rows={data.files || []} />}
              {view === 'loyalty' && <Loyalty data={data.loyalty} brand={brand} />}
              {view === 'profile' && <Profile slug={portal.slug} data={data.profile} privacyEmail={data.privacy_email} onSaved={p => setData(d => (d ? { ...d, profile: p } : d))} />}
            </main>
          </div>
        )}

        {portal && (portal.support_phone || portal.support_email) && (
          <footer className="mx-auto mt-10 flex max-w-md flex-col items-center gap-3 text-center">
            <p className="text-sm font-medium text-muted">{t('contact_us')}</p>
            <div className="flex flex-wrap justify-center gap-2">
              {portal.support_phone && <Button href={`https://wa.me/${portal.support_phone}`} external variant="secondary" size="sm" icon={ChatBubbleLeftRightIcon}>{t('whatsapp_us')}</Button>}
              {portal.support_email && <Button href={`mailto:${portal.support_email}`} external variant="secondary" size="sm" icon={EnvelopeIcon}>{t('email_us')}</Button>}
            </div>
          </footer>
        )}
      </div>
    </div>
  )
}

export const getServerSideProps: GetServerSideProps<Props> = async ({ params, res }) => {
  res.setHeader('Cache-Control', 'private, no-store')
  try {
    const { supabaseAdmin } = await import('@/lib/supabase')
    const { portalBySlug, brandingOut } = await import('@/lib/portal/server')
    const p = await portalBySlug(supabaseAdmin(), String(params?.slug || ''))
    if (!p) { res.statusCode = 404; return { props: { portal: null } } }
    return { props: { portal: brandingOut(p) as Branding } }
  } catch {
    res.statusCode = 404
    return { props: { portal: null } }
  }
}
