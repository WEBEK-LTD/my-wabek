// Public QR warranty registration page: /warranty/:slug (#80). Mobile first.
import { toLatinDigits } from '@/lib/bot-text'
import { useState } from 'react'
import type { GetServerSideProps } from 'next'
import Head from 'next/head'
import axios from 'axios'
import { CheckBadgeIcon, LockClosedIcon, ShieldCheckIcon, ExclamationTriangleIcon, ArrowPathIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Checkbox, Field, Input, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import { LANGUAGES, setStoredLang, whenLangLoaded } from '@/lib/i18n'
import messages from '@/locales/public/warranty-register'
import { loadRegistrationPage, type PublicRegistrationPage } from '@/lib/crm-support/warranties'
import serialMessages from '@/locales/public/field-warranty-serial'
import { findSerial, recordScan } from '@/lib/field-team/serials'
import { normalizeSerial } from '@/lib/field-team/core/serials'

// serial: printed label scanned (field-team #118) — prefilled and locked when it is valid.
interface Props { page: PublicRegistrationPage | null; serial?: { value: string; state: 'ok' | 'used' | 'unknown' | 'void' } | null }

const dateOnly = (iso: string) => new Date(`${iso}T12:00:00`)

export default function WarrantyRegisterPage({ page, serial }: Props) {
  const { t, lang, dir, fmtDate, fmtNumber } = useT(messages)
  const { t: ts } = useT(serialMessages)
  const lockedSerial = serial?.state === 'ok' ? serial.value : null
  const [form, setForm] = useState({ name: '', phone: '', serial: lockedSerial || '', purchase: '', consent: false })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [done, setDone] = useState<{ product_name: string; expires_on: string; already?: boolean } | null>(null)
  const today = new Date().toISOString().slice(0, 10)

  const changeLang = (code: string) => whenLangLoaded(code, () => {
    setStoredLang(code)
    window.dispatchEvent(new CustomEvent('langchange', { detail: code }))
  })

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!page) return
    const errs: Record<string, string> = {}
    if (!form.name.trim()) errs.name = t('f_name')
    // Same rule as the server: with the country code, in any digits.
    const digits = toLatinDigits(form.phone).replace(/[^\d]/g, '').replace(/^00/, '')
    if (digits.length < 8 || digits.length > 16 || digits.startsWith('0')) errs.phone = t('f_phone_hint')
    if (page.ask_serial && !form.serial.trim()) errs.serial_number = t('f_serial_hint')
    if (!form.consent) errs.consent = t('consent')
    setErrors(errs)
    setFormError(null)
    if (Object.keys(errs).length) return
    setBusy(true)
    try {
      const { data } = await axios.post(`/api/public/warranty/${encodeURIComponent(page.slug)}`, {
        name: form.name.trim(), phone: form.phone, serial_number: form.serial.trim() || undefined,
        purchase_date: form.purchase || undefined, consent: true,
      })
      setDone({ product_name: data.product_name, expires_on: data.expires_on, already: !!data.already })
    } catch (err) {
      const r = (err as { response?: { status?: number; data?: { field?: string; code?: string } } }).response
      if (r?.status === 429) setFormError(t('err_rate'))
      else if (r?.data?.code === 'serial_unknown' || r?.data?.code === 'serial_used' || r?.data?.code === 'serial_void') setErrors({ serial_number: ts(`err_${r.data.code}`) })
      else if (r?.data?.field === 'phone') setErrors({ phone: t('f_phone_hint') })
      else if (r?.data?.field === 'serial_number') setErrors({ serial_number: t('f_serial_hint') })
      else if (r?.data?.field === 'purchase_date') setErrors({ purchase_date: t('f_purchase') })
      else setFormError(t('err_generic'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div dir={dir} lang={lang} className="min-h-screen bg-surface-2 text-ink">
      <Head>
        <title>{page ? `${page.title} · ${page.product_name}` : t('not_found_title')}</title>
        <meta name="robots" content="noindex" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>
      <div className="h-36 bg-brand-gradient sm:h-44" aria-hidden="true" />
      <main className="mx-auto -mt-24 w-full max-w-md px-4 pb-10 sm:-mt-28">
        <div className="mb-3 flex justify-end">
          <label className="sr-only" htmlFor="w-lang">{t('language')}</label>
          <select id="w-lang" value={lang} onChange={e => changeLang(e.target.value)}
            className="rounded-full border border-[rgba(4,40,44,0.18)] bg-white/80 px-3 py-1 text-xs font-medium text-[#04282C] backdrop-blur">
            {LANGUAGES.map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
          </select>
        </div>
        <div className="overflow-hidden rounded-panel border border-line bg-surface shadow-dropdown">
          {!page ? (
            <div className="flex flex-col items-center gap-3 px-6 py-12 text-center">
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-warning-bg text-warning"><ExclamationTriangleIcon className="h-7 w-7" aria-hidden="true" /></span>
              <h1 className="text-xl font-bold">{t('not_found_title')}</h1>
              <p className="text-sm text-muted">{t('not_found_body')}</p>
            </div>
          ) : done ? (
            <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
              <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-gradient text-[#04282C] shadow-glow"><CheckBadgeIcon className="h-9 w-9" aria-hidden="true" /></span>
              <h1 className="text-xl font-bold">{done.already ? t('done_already') : t('done_title')}</h1>
              <p className="text-[15px] text-body">{t('done_body', { product: done.product_name, date: fmtDate(dateOnly(done.expires_on)) })}</p>
              <p className="text-sm text-muted">{t('done_whatsapp')}</p>
              <Button variant="secondary" size="sm" icon={ArrowPathIcon} className="mt-2"
                onClick={() => { setDone(null); setForm(f => ({ ...f, serial: '', purchase: '' })) }}>{t('register_another')}</Button>
            </div>
          ) : (
            <>
              <div className="flex items-start gap-3 border-b border-line-soft px-5 py-5">
                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-chip text-brand-ink"><ShieldCheckIcon className="h-6 w-6" aria-hidden="true" /></span>
                <div className="min-w-0">
                  <h1 className="text-lg font-bold leading-snug"><bdi>{page.title}</bdi></h1>
                  <p className="text-sm text-body"><bdi>{page.product_name}</bdi>{page.business_name ? ` · ${t('by', { name: `\u2068${page.business_name}\u2069` })}` : ''}</p>
                  <Badge size="sm" tone="brand" className="mt-2">{t('months', { n: fmtNumber(page.warranty_months) })}</Badge>
                </div>
              </div>
              <form noValidate onSubmit={submit} className="flex flex-col gap-4 px-5 py-5">
                <p className="text-sm leading-relaxed text-muted">{t('intro', { months: fmtNumber(page.warranty_months) })}</p>
                <Field label={t('f_name')} required error={errors.name}>
                  <Input autoComplete="name" value={form.name} maxLength={120} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} dir="auto" />
                </Field>
                <Field label={t('f_phone')} required hint={errors.phone ? undefined : t('f_phone_hint')} error={errors.phone}>
                  <Input type="tel" inputMode="tel" autoComplete="tel" dir="ltr" placeholder="+" value={form.phone} maxLength={24}
                    onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} />
                </Field>
                {serial && serial.state !== 'ok' && (
                  <p role="alert" className="flex items-start gap-2 rounded-card bg-warning-bg px-3 py-2 text-sm text-warning">
                    <ExclamationTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{serial.state === 'used' ? ts('notice_used') : ts('notice_unknown')}
                  </p>
                )}
                {(page.ask_serial || lockedSerial) && (
                  <Field label={lockedSerial ? ts('serial_scanned') : t('f_serial')} required hint={errors.serial_number || lockedSerial ? undefined : t('f_serial_hint')} error={errors.serial_number}>
                    <Input value={form.serial} maxLength={120} dir="ltr" className="font-mono" autoCapitalize="characters" readOnly={!!lockedSerial}
                      onChange={e => setForm(f => ({ ...f, serial: e.target.value }))} />
                  </Field>
                )}
                <Field label={t('f_purchase')} hint={errors.purchase_date ? undefined : t('f_purchase_hint')} error={errors.purchase_date}>
                  <Input type="date" value={form.purchase} max={today} onChange={e => setForm(f => ({ ...f, purchase: e.target.value }))} />
                </Field>
                <div className={cn('rounded-card border p-3', errors.consent ? 'border-danger' : 'border-line')}>
                  <Checkbox label={t('consent')} checked={form.consent} onChange={e => setForm(f => ({ ...f, consent: e.target.checked }))} />
                </div>
                {formError && <p role="alert" className="rounded-card bg-danger-bg px-3 py-2 text-sm text-danger">{formError}</p>}
                <Button type="submit" size="lg" fullWidth loading={busy} icon={ShieldCheckIcon}>{t('submit')}</Button>
                {page.business_name && (
                  <p className="flex items-center justify-center gap-1.5 text-center text-xs text-muted">
                    <LockClosedIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('secure', { name: page.business_name })}
                  </p>
                )}
              </form>
            </>
          )}
        </div>
      </main>
    </div>
  )
}

export const getServerSideProps: GetServerSideProps<Props> = async ({ params, res, req, query }) => {
  const page = await loadRegistrationPage(String(params?.slug || '')).catch(() => null)
  if (!page) res.statusCode = 404
  res.setHeader('Cache-Control', 'private, no-store')
  // A printed label's QR (?s=<serial>): count the scan, prefill the serial when it is valid.
  let serial: Props['serial'] = null
  const scanned = page && typeof query.s === 'string' ? normalizeSerial(query.s) : null
  if (page && scanned) {
    const found = await findSerial(page, scanned).catch(() => null)
    const state = !found ? 'unknown' : found.status === 'registered' ? 'used' : found.status === 'void' ? 'void' : 'ok'
    await recordScan(page, { serial: found, text: scanned, outcome: state === 'ok' || state === 'used' ? 'view' : state === 'void' ? 'void' : 'unknown', headers: req.headers, remote: req.socket?.remoteAddress })
    serial = { value: found?.serial || scanned, state }
  }
  return {
    props: {
      page: page ? {
        slug: page.slug, title: page.title, product_name: page.product_name, warranty_months: page.warranty_months,
        ask_serial: page.ask_serial, business_name: page.business_name,
      } : null,
      serial,
    },
  }
}
