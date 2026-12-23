// Renders a landing / link-in-bio page from its blocks. Used by the public
// pages (/p/<slug>, /bio/<slug>) and by the editor's live preview, so what the
// owner sees is exactly what visitors get. Colours come from the page theme,
// not from the app's light/dark mode.
import { symbolOrder } from '@/lib/symbol-order'
import React, { useMemo, useRef, useState } from 'react'
import { ArrowTopRightOnSquareIcon, CalendarDaysIcon, ChatBubbleLeftRightIcon, CheckCircleIcon, GlobeAltIcon, StarIcon as StarOutline } from '@heroicons/react/24/outline'
import { StarIcon } from '@heroicons/react/24/solid'
import { translate } from '@/lib/i18n-local'
import { waLink, type Block, type FormField, type PageTheme } from '@/lib/journeys/landing-blocks'
import { toLatinDigits } from '@/lib/bot-text'
import messages from '@/locales/public/landing'

export interface ViewProduct { id: string; name: string; price: number; currency: string; image_url: string | null; product_url: string | null }
export interface ViewReview { id: string; author: string; rating: number; text: string }
export interface ViewPage {
  kind: 'landing' | 'bio'
  title: string
  language: string
  theme: PageTheme
  blocks: Block[]
  products: Record<string, ViewProduct>
  reviews: Record<string, ViewReview>
  booking_path: string | null
  wa_number: string | null
}

/** Brand names are written the way the networks write them. */
const NETWORK_NAMES: Record<string, string> = { instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok', x: 'X', youtube: 'YouTube', linkedin: 'LinkedIn', snapchat: 'Snapchat', telegram: 'Telegram' }

type LeadResult = { ok: true; message?: string } | { ok: false; fields?: string[]; error?: string }

function hexToRgb(hex: string): [number, number, number] {
  const m = hex.replace('#', '')
  return [parseInt(m.slice(0, 2), 16), parseInt(m.slice(2, 4), 16), parseInt(m.slice(4, 6), 16)]
}
const luminance = ([r, g, b]: [number, number, number]) => {
  const c = [r, g, b].map(v => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 })
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}

export function themeVars(theme: PageTheme): React.CSSProperties {
  const rgb = hexToRgb(theme.color)
  const onAccent = luminance(rgb) > 0.45 ? '#0B1F21' : '#FFFFFF'
  const dark = theme.background === 'dark'
  const bg = dark ? '#0B1A1C' : theme.background === 'tint' ? `rgba(${rgb.join(',')},0.08)` : '#F5F8F8'
  return {
    ['--pg-accent' as string]: theme.color,
    ['--pg-accent-soft' as string]: `rgba(${rgb.join(',')},${dark ? 0.22 : 0.12})`,
    ['--pg-on-accent' as string]: onAccent,
    ['--pg-bg' as string]: bg,
    ['--pg-card' as string]: dark ? '#122629' : '#FFFFFF',
    ['--pg-text' as string]: dark ? '#E8F1F1' : '#0F2326',
    ['--pg-muted' as string]: dark ? '#9DB4B6' : '#5A6D70',
    ['--pg-border' as string]: dark ? 'rgba(232,241,241,0.12)' : 'rgba(15,35,38,0.10)',
    ['--pg-radius' as string]: theme.radius === 'round' ? '22px' : theme.radius === 'square' ? '6px' : '14px',
  }
}

function money(n: number, currency: string, lang: string) {
  try { return symbolOrder(new Intl.NumberFormat(lang === 'ar' ? 'ar-u-nu-latn' : lang, { style: 'currency', currency }).format(n)) } catch { return `${n} ${currency}` }
}

export function PageView({ page, mode, onClick, onLead }: {
  page: ViewPage
  mode: 'live' | 'preview'
  onClick?: (blockId: string, target: string) => void
  onLead?: (blockId: string, values: Record<string, string>, website: string) => Promise<LeadResult>
}) {
  const lang = page.language
  const t = (k: keyof typeof messages.en, v?: Record<string, string | number>) => translate(messages, lang, k, v)
  const dir = lang === 'ar' ? 'rtl' : 'ltr'
  const vars = useMemo(() => themeVars(page.theme), [page.theme])
  const outline = page.theme.button === 'outline'
  const btn = `inline-flex min-h-[48px] w-full items-center justify-center gap-2 px-5 text-center leading-tight text-[15px] font-semibold transition hover:brightness-105 active:brightness-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--pg-accent)] ${outline ? 'border-2 border-[var(--pg-accent)] bg-transparent text-[var(--pg-text)]' : 'bg-[var(--pg-accent)] text-[var(--pg-on-accent)]'}`
  const card = 'rounded-[var(--pg-radius)] border border-[var(--pg-border)] bg-[var(--pg-card)]'
  const waNumber = (n?: unknown) => String(n || '') || page.wa_number || ''
  const firstForm = page.blocks.find(b => b.type === 'form')
  const formRef = useRef<HTMLDivElement>(null)
  const track = (id: string, target: string) => { if (mode === 'live') onClick?.(id, target) }
  const narrow = page.kind === 'bio'
  // The editor preview is a phone frame: never use the wide-screen sizes there.
  const compact = mode === 'preview'

  const link = (href: string, id: string, target: string, children: React.ReactNode, className = btn, external = true) => (
    <a href={href} onClick={() => track(id, target)} className={className} style={{ borderRadius: 'var(--pg-radius)' }}
      {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{children}</a>
  )
  const placeholder = (text: string) => mode === 'preview' ? <p className="rounded-[var(--pg-radius)] border border-dashed border-[var(--pg-border)] p-4 text-center text-sm text-[var(--pg-muted)]">{text}</p> : null

  return (
    <div dir={dir} lang={lang} style={vars} className="min-h-full bg-[var(--pg-bg)] text-[var(--pg-text)]">
      <main className={`mx-auto flex w-full flex-col gap-5 px-4 ${compact ? 'py-6' : 'py-8 sm:py-12'} ${narrow ? 'max-w-md' : 'max-w-2xl'}`}>
        {page.blocks.map(b => {
          switch (b.type) {
            case 'profile': return (
              <section key={b.id} className="flex flex-col items-center gap-3 text-center">
                {b.avatar_url ? <img src={String(b.avatar_url)} alt="" className="h-24 w-24 rounded-full border-4 border-[var(--pg-card)] object-cover shadow" />
                  : <span aria-hidden="true" className="flex h-24 w-24 items-center justify-center rounded-full bg-[var(--pg-accent)] text-3xl font-bold text-[var(--pg-on-accent)]">{(String(b.name || page.title).trim()[0] || '').toUpperCase()}</span>}
                <h1 className="text-2xl font-bold" dir="auto">{String(b.name || page.title)}</h1>
                {b.bio ? <p className="max-w-sm whitespace-pre-line text-[15px] leading-6 text-[var(--pg-muted)]" dir="auto">{String(b.bio)}</p> : null}
              </section>
            )
            case 'hero': {
              const target = String(b.cta_target)
              const label = String(b.cta_label || '') || (target === 'booking' ? t('book') : target === 'whatsapp' ? t('chat') : '')
              let cta: React.ReactNode = null
              if (label) {
                if (target === 'whatsapp' && waNumber()) cta = link(waLink(waNumber()), b.id, 'whatsapp', <><ChatBubbleLeftRightIcon className="h-5 w-5" aria-hidden="true" />{label}</>)
                else if (target === 'booking' && page.booking_path) cta = link(page.booking_path, b.id, 'booking', <><CalendarDaysIcon className="h-5 w-5" aria-hidden="true" />{label}</>)
                else if (target === 'url' && b.cta_url) cta = link(String(b.cta_url), b.id, 'url', <>{label}<ArrowTopRightOnSquareIcon className="h-4 w-4" aria-hidden="true" /></>)
                else if (target === 'form' && firstForm) cta = <button type="button" className={btn} style={{ borderRadius: 'var(--pg-radius)' }} onClick={() => { track(b.id, 'form'); formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }}>{label}</button>
              }
              return (
                <section key={b.id} className={`${card} overflow-hidden`}>
                  {b.image_url ? <img src={String(b.image_url)} alt="" className="aspect-[16/9] w-full object-cover" /> : <div aria-hidden="true" className="h-2 bg-[var(--pg-accent)]" />}
                  <div className={`flex flex-col gap-3 ${compact ? 'p-5' : 'p-6 sm:p-8'}`}>
                    {b.title ? <h1 className={`font-bold leading-tight ${compact ? 'text-[26px]' : 'text-[28px] sm:text-4xl'}`} dir="auto">{String(b.title)}</h1> : null}
                    {b.subtitle ? <p className="whitespace-pre-line text-base leading-7 text-[var(--pg-muted)]" dir="auto">{String(b.subtitle)}</p> : null}
                    {cta && <div className={`mt-2 ${compact ? '' : 'sm:max-w-xs'}`}>{cta}</div>}
                  </div>
                </section>
              )
            }
            case 'text': return (
              <section key={b.id} className={`${card} p-6`}>
                {b.heading ? <h2 className="mb-2 text-xl font-bold" dir="auto">{String(b.heading)}</h2> : null}
                {b.body ? <p className="whitespace-pre-line text-[15px] leading-7 text-[var(--pg-muted)]" dir="auto">{String(b.body)}</p> : null}
              </section>
            )
            case 'image': {
              if (!b.image_url) return <React.Fragment key={b.id}>{placeholder('—')}</React.Fragment>
              const img = <img src={String(b.image_url)} alt={String(b.alt || '')} className="w-full rounded-[var(--pg-radius)] object-cover" />
              return <section key={b.id}>{b.link ? link(String(b.link), b.id, 'image', img, 'block') : img}</section>
            }
            case 'products': {
              const items = (b.product_ids as string[]).map(id => page.products[id]).filter(Boolean)
              if (!items.length) return <React.Fragment key={b.id}>{placeholder(t('no_products'))}</React.Fragment>
              return (
                <section key={b.id} className="flex flex-col gap-3">
                  {b.title ? <h2 className="text-xl font-bold" dir="auto">{String(b.title)}</h2> : null}
                  <ul className={`grid gap-3 ${narrow ? 'grid-cols-1' : compact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-2'}`}>
                    {items.map(p => (
                      <li key={p.id} className={`${card} flex flex-col overflow-hidden`}>
                        {p.image_url ? <img src={p.image_url} alt="" className="aspect-square w-full object-cover" /> : <div aria-hidden="true" className="aspect-[4/1] bg-[var(--pg-accent-soft)]" />}
                        <div className="flex flex-1 flex-col gap-2 p-3">
                          <p className="line-clamp-2 text-sm font-semibold" dir="auto">{p.name}</p>
                          <p className="text-sm text-[var(--pg-muted)]" dir="ltr">{money(p.price, p.currency, lang)}</p>
                          <div className="mt-auto">
                            {b.button === 'link' && p.product_url
                              ? link(p.product_url, b.id, p.id, t('view'), `${btn} !min-h-[40px] text-sm`)
                              : waNumber() ? link(waLink(waNumber(), t('order_text', { name: p.name })), b.id, p.id, t('order_wa'), `${btn} !min-h-[40px] text-sm`) : null}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              )
            }
            case 'booking': {
              if (!page.booking_path) return <React.Fragment key={b.id}>{placeholder(t('booking_missing'))}</React.Fragment>
              return (
                <section key={b.id} className={`${card} flex flex-col items-center gap-3 p-6 text-center`}>
                  <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--pg-accent-soft)] text-[var(--pg-accent)]"><CalendarDaysIcon className="h-6 w-6" aria-hidden="true" /></span>
                  {b.title ? <h2 className="text-lg font-bold" dir="auto">{String(b.title)}</h2> : null}
                  <div className="w-full sm:max-w-xs">{link(page.booking_path, b.id, 'booking', String(b.label || t('book')), btn, false)}</div>
                </section>
              )
            }
            case 'whatsapp': {
              const n = waNumber(b.number)
              if (!n) return <React.Fragment key={b.id}>{placeholder(t('chat'))}</React.Fragment>
              return <section key={b.id}>{link(waLink(n, String(b.message || '') || undefined), b.id, 'whatsapp', <><ChatBubbleLeftRightIcon className="h-5 w-5" aria-hidden="true" />{String(b.label || t('chat'))}</>,
                'inline-flex min-h-[52px] w-full items-center justify-center gap-2 bg-[#25D366] px-5 text-[15px] font-semibold text-[#0B2B1A] transition hover:brightness-105')}</section>
            }
            case 'testimonials': {
              const items = (b.review_ids as string[]).map(id => page.reviews[id]).filter(Boolean)
              if (!items.length) return <React.Fragment key={b.id}>{placeholder(t('no_reviews'))}</React.Fragment>
              return (
                <section key={b.id} className="flex flex-col gap-3">
                  {b.title ? <h2 className="text-xl font-bold" dir="auto">{String(b.title)}</h2> : null}
                  <ul className="flex flex-col gap-3">
                    {items.map(r => (
                      <li key={r.id} className={`${card} p-4`}>
                        <p className="flex gap-0.5 text-[#F5A623]" aria-label={t('rating', { n: r.rating })}>
                          {[1, 2, 3, 4, 5].map(i => (i <= r.rating ? <StarIcon key={i} className="h-4 w-4" aria-hidden="true" /> : <StarOutline key={i} className="h-4 w-4" aria-hidden="true" />))}
                        </p>
                        <p className="mt-2 whitespace-pre-line text-[15px] leading-6" dir="auto">{r.text}</p>
                        {r.author && <p className="mt-2 text-sm text-[var(--pg-muted)]" dir="auto">— {r.author}</p>}
                      </li>
                    ))}
                  </ul>
                </section>
              )
            }
            case 'links': {
              const items = (b.items as Array<{ id: string; label: string; url: string }>) || []
              if (!items.length) return <React.Fragment key={b.id}>{placeholder(t('no_links'))}</React.Fragment>
              return (
                <nav key={b.id} className="flex flex-col gap-3">
                  {items.map(it => <React.Fragment key={it.id}>{link(it.url, b.id, it.id, <span dir="auto">{it.label}</span>, outline ? btn : `${btn} !bg-[var(--pg-card)] !text-[var(--pg-text)] border border-[var(--pg-border)] shadow-sm`)}</React.Fragment>)}
                </nav>
              )
            }
            case 'social': {
              const items = (b.items as Array<{ network: string; url: string }>) || []
              if (!items.length) return null
              return (
                <nav key={b.id} className="flex flex-wrap justify-center gap-2">
                  {items.map((it, i) => <React.Fragment key={i}>{link(it.url, b.id, it.network,
                    <><GlobeAltIcon className="h-4 w-4" aria-hidden="true" />{it.network === 'website' ? t('website') : NETWORK_NAMES[it.network] || it.network}</>,
                    'inline-flex h-10 items-center gap-1.5 rounded-full border border-[var(--pg-border)] bg-[var(--pg-card)] px-4 text-sm font-medium')}</React.Fragment>)}
                </nav>
              )
            }
            case 'form': return <div key={b.id} ref={b.id === firstForm?.id ? formRef : undefined} className="scroll-mt-6"><LeadForm block={b} t={t} btn={btn} card={card} mode={mode} onLead={onLead} /></div>
            default: return null
          }
        })}
        <footer className="pt-4 text-center text-xs text-[var(--pg-muted)]">
          <a href="https://waabek.com" target="_blank" rel="noopener noreferrer" className="hover:underline">{t('powered')}</a>
        </footer>
      </main>
    </div>
  )
}

function LeadForm({ block, t, btn, card, mode, onLead }: {
  block: Block; t: (k: keyof typeof messages.en, v?: Record<string, string | number>) => string; btn: string; card: string; mode: 'live' | 'preview'
  onLead?: (blockId: string, values: Record<string, string>, website: string) => Promise<LeadResult>
}) {
  const fields = (block.fields as FormField[]) || []
  const [values, setValues] = useState<Record<string, string>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [state, setState] = useState<'idle' | 'sending' | 'done' | 'error'>('idle')
  const [msg, setMsg] = useState('')
  const [website, setWebsite] = useState('')
  const input = 'h-12 w-full rounded-[calc(var(--pg-radius)*0.7)] border border-[var(--pg-border)] bg-[var(--pg-bg)] px-3.5 text-[15px] text-[var(--pg-text)] placeholder:text-[var(--pg-muted)] focus:border-[var(--pg-accent)] focus:outline-none focus:ring-4 focus:ring-[var(--pg-accent-soft)]'
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const errs: Record<string, string> = {}
    for (const f of fields) {
      const v = (values[f.key] || '').trim()
      if (f.required && !v) errs[f.key] = t('required')
      else if (v && (f.type === 'tel' || f.key === 'phone') && toLatinDigits(v).replace(/[^0-9]/g, '').length < 7) errs[f.key] = t('invalid_phone')
      else if (v && f.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) errs[f.key] = t('invalid_email')
    }
    setErrors(errs)
    if (Object.keys(errs).length || mode === 'preview' || !onLead) { if (mode === 'preview' && !Object.keys(errs).length) setState('done'); return }
    setState('sending')
    const r = await onLead(block.id, values, website)
    if (r.ok) { setState('done'); setMsg(r.message || '') }
    else {
      setState('error')
      if (r.fields?.length) setErrors(Object.fromEntries(r.fields.map(k => [k, k === 'phone' || fields.find(f => f.key === k)?.type === 'tel' ? t('invalid_phone') : t('invalid_value')])))
      setMsg(r.error || t('error_generic'))
    }
  }
  if (state === 'done') {
    return (
      <section className={`${card} flex flex-col items-center gap-3 p-8 text-center`} role="status">
        <CheckCircleIcon className="h-12 w-12 text-[var(--pg-accent)]" aria-hidden="true" />
        <p className="text-base font-semibold" dir="auto">{msg || String(block.success_message || '') || t('thanks')}</p>
      </section>
    )
  }
  return (
    <form onSubmit={submit} noValidate className={`${card} flex flex-col gap-4 p-6`}>
      {block.title ? <h2 className="text-xl font-bold" dir="auto">{String(block.title)}</h2> : null}
      {fields.map(f => {
        const id = `f-${block.id}-${f.key}`
        const common = { id, name: f.key, value: values[f.key] || '', 'aria-invalid': !!errors[f.key] || undefined, 'aria-describedby': errors[f.key] ? `${id}-err` : undefined,
          onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setValues(v => ({ ...v, [f.key]: e.target.value })) }
        return (
          <div key={f.key} className="flex flex-col gap-1.5">
            <label htmlFor={id} className="text-sm font-medium" dir="auto">{f.label}{f.required && <span className="text-[var(--pg-accent)]"> *</span>}</label>
            {f.type === 'textarea' ? <textarea {...common} rows={4} dir="auto" className={`${input} h-auto py-3`} />
              : f.type === 'select' ? <select {...common} className={input}><option value="">{t('select')}</option>{(f.options || []).map(o => <option key={o} value={o}>{o}</option>)}</select>
              : <input {...common} type={f.type === 'tel' ? 'tel' : f.type === 'email' ? 'email' : 'text'} inputMode={f.type === 'tel' ? 'tel' : undefined} autoComplete={f.key === 'phone' ? 'tel' : f.key === 'name' ? 'name' : f.key === 'email' ? 'email' : undefined}
                dir={f.type === 'tel' || f.type === 'email' ? 'ltr' : 'auto'} placeholder={f.type === 'tel' ? '+966 5x xxx xxxx' : undefined} className={input} />}
            {errors[f.key] && <p id={`${id}-err`} className="text-sm text-[#D93652]">{errors[f.key]}</p>}
          </div>
        )
      })}
      {/* Honeypot: hidden from people, filled by bots. */}
      <input type="text" name="website" tabIndex={-1} autoComplete="off" value={website} onChange={e => setWebsite(e.target.value)} className="absolute -left-[9999px] h-0 w-0 opacity-0" aria-hidden="true" />
      {block.consent_text ? <p className="text-xs leading-5 text-[var(--pg-muted)]" dir="auto">{String(block.consent_text)}</p> : null}
      {state === 'error' && msg && <p role="alert" className="text-sm text-[#D93652]">{msg}</p>}
      <button type="submit" disabled={state === 'sending'} className={btn} style={{ borderRadius: 'var(--pg-radius)' }}>{state === 'sending' ? t('sending') : String(block.submit_label || '') || t('send')}</button>
    </form>
  )
}
