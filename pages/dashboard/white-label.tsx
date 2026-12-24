// @ts-nocheck
import { useState, useEffect } from 'react'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { useQuery, useMutation, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  SwatchIcon, GlobeAltIcon, CheckCircleIcon, XCircleIcon, ClockIcon, MagnifyingGlassIcon,
  LifebuoyIcon, AdjustmentsHorizontalIcon, EyeIcon, BookOpenIcon, ChatBubbleLeftRightIcon, HomeIcon, UsersIcon,
  ShieldCheckIcon,
} from '@heroicons/react/24/outline'
import { apiError } from '@/components/settings/Shared'
import { Badge, Button, Card, Field, Input, PageHeader, Skeleton, Switch, Textarea, Table, TBody, TD, TH, THead, TR } from '@/components/ui'
import { CopyButton, Notice, PlanGate, SectionTitle, rich } from '@/components/settings/Shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/white-label'
import { hexColor } from '@/lib/hex-color'

/** Same rule as the real theme (hooks/useWhiteLabel brandThemeCss): only light backgrounds are applied. */
function isLight(hex) {
  if (!/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(hex || '')) return false
  let h = hex.slice(1)
  if (h.length === 3) h = h.split('').map(c => c + c).join('')
  const n = parseInt(h, 16)
  const f = c => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) }
  return 0.2126 * f((n >> 16) & 255) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255) > 0.75
}

export default function WhiteLabelPage() {
  return <PlanGate feature="allow_white_label"><WhiteLabelContent /></PlanGate>
}

function ColorField({ label, value, onChange, error }) {
  const hex = hexColor(value) || '#000000'
  return (
    <Field label={label} error={error}>
      <div className="flex items-center gap-2">
        <label className="relative h-11 w-11 shrink-0 cursor-pointer overflow-hidden rounded-field border border-line-strong" style={{ backgroundColor: hex }}>
          <span className="sr-only">{label}</span>
          <input type="color" value={hex} onChange={e => onChange(e.target.value)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
        </label>
        <Input value={value} onChange={e => onChange(e.target.value)} onBlur={() => { const v = hexColor(value); if (v && v !== value) onChange(v) }} invalid={!!error} dir="ltr" className="font-mono" aria-label={`${label} (HEX)`} />
      </div>
    </Field>
  )
}

function WhiteLabelContent() {
  const { t } = useT(messages)
  const qc = useQueryClient()
  const [dnsStatus, setDnsStatus] = useState(null) // null | 'ok' | 'pending' | 'error'
  const [dnsChecking, setDnsChecking] = useState(false)

  const checkDns = async () => {
    if (!form.custom_domain) return
    setDnsChecking(true)
    try {
      const { data } = await axios.get(`/api/white-label/check-dns?domain=${encodeURIComponent(form.custom_domain)}`)
      setDnsStatus(data.status)
    } catch { setDnsStatus('error') }
    finally { setDnsChecking(false) }
  }

  const [form, setForm] = useState({
    brand_name: '', brand_logo: '', brand_color: '#00D46A',
    brand_secondary_color: '#F8FAFC', custom_domain: '',
    favicon_url: '', support_email: '', support_whatsapp: '',
    hide_powered_by: false, custom_css: '', custom_footer: '',
  })
  const [logoError, setLogoError] = useState(false)
  const [fieldErrors, setFieldErrors] = useState({}) // { brand_logo?: string, favicon_url?: string }

  const { data, isLoading, isError, refetch, isFetching } = useQuery('white-label', () => axios.get('/api/white-label').then(r => r.data), { retry: 1 })
  // Never save over settings we could not load (it would replace them with defaults).
  const loadFailed = isError && !data

  useEffect(() => {
    if (data?.settings && Object.keys(data.settings).length > 0) {
      setForm(prev => ({ ...prev, ...data.settings }))
    }
  }, [data])
  useEffect(() => { setLogoError(false) }, [form.brand_logo])

  const saveMut = useMutation(
    (body) => axios.put('/api/white-label', body),
    {
      onSuccess: (r) => {
        qc.invalidateQueries('white-label')
        if (r.data.domain_status === 'verification_required') {
          toast.success(t('savedNeedsVerify'))
        } else if (r.data.domain_status === 'configured') {
          toast.success(t('savedDomain'))
        } else if (r.data.domain_status === 'netlify_error') {
          toast.success(t('savedSettings'))
          // Don't expose internal infra error to user
        } else {
          toast.success(t('savedWhiteLabel'))
        }
      },
      onError: (e) => {
        const msg = apiError(e, t('saveError'))
        const field = e?.response?.data?.field
        if (field) setFieldErrors({ [field]: msg })
        toast.error(msg)
      },
    }
  )

  const verifyMut = useMutation(
    () => axios.post('/api/white-label', { action: 'verify_domain' }).then(r => r.data),
    {
      onSuccess: (d) => {
        qc.invalidateQueries('white-label')
        if (d.domain_status === 'configured') toast.success(t('verifiedToast'))
        else toast(t('verifiedNetlifyError'))
      },
      onError: (e) => toast.error(e?.response?.data?.code === 'domain_txt_missing' ? t('txtNotFound') : apiError(e, t('saveError'))),
    }
  )

  const set = (key, val) => {
    setForm(f => ({ ...f, [key]: val }))
    setFieldErrors(fe => (fe[key] ? { ...fe, [key]: undefined } : fe))
  }
  // DNS instructions come from the server (target host from config, public-suffix-aware host name).
  const savedDomain = data?.domain?.domain || null
  const domainDirty = (form.custom_domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '') !== (savedDomain || '')
  const dns = !domainDirty ? data?.domain?.dns : null
  const dnsTarget = dns?.target || data?.dns_target || ''
  const hostName = dns?.host || '—'
  const verification = !domainDirty ? data?.domain?.verification : null
  const domainVerified = !domainDirty && !!savedDomain && data?.domain?.verified

  return (
    <DashboardLayout title={t('pageTitle')}>
      <div className="space-y-6 pb-24">
        <PageHeader
          eyebrow={t('eyebrow')}
          title={t('title')}
          description={t('description')}
          actions={<Button variant="secondary" icon={BookOpenIcon} href="/docs/guides/white-label">{t('guide')}</Button>}
        />

        {loadFailed && (
          <Notice tone="danger" icon={XCircleIcon} title={t('loadErrorTitle')}
            action={<Button size="sm" variant="secondary" loading={isFetching} onClick={() => refetch()}>{t('retry')}</Button>}>
            {t('loadErrorBody')}
          </Notice>
        )}

        {loadFailed ? null : isLoading ? (
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
            <div className="space-y-5">{[0, 1, 2].map(i => <Skeleton key={i} className="h-56 w-full rounded-panel" />)}</div>
            <Skeleton className="h-80 w-full rounded-panel" />
          </div>
        ) : (
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
            <div className="space-y-5">
              {/* Brand */}
              <Card>
                <SectionTitle icon={SwatchIcon} title={t('brandTitle')} subtitle={t('brandSubtitle')} />
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={t('brandName')}>
                    <Input value={form.brand_name} onChange={e => set('brand_name', e.target.value)} placeholder={t('brandNamePlaceholder')} />
                  </Field>
                  <Field label={t('logoUrl')} hint={t('logoHint')} error={fieldErrors.brand_logo}>
                    <Input value={form.brand_logo} onChange={e => set('brand_logo', e.target.value)} placeholder="https://..." dir="ltr" />
                  </Field>
                  <ColorField label={t('primaryColor')} value={form.brand_color} onChange={v => set('brand_color', v)} error={fieldErrors.brand_color} />
                  <div>
                    <ColorField label={t('bgColor')} value={form.brand_secondary_color} onChange={v => set('brand_secondary_color', v)} error={fieldErrors.brand_secondary_color} />
                    <p className="mt-1 text-xs text-muted">{t('bgColorHint')}</p>
                  </div>
                  <Field label={t('faviconUrl')} className="sm:col-span-2" error={fieldErrors.favicon_url}>
                    <Input value={form.favicon_url} onChange={e => set('favicon_url', e.target.value)} placeholder="https://..." dir="ltr" />
                  </Field>
                </div>
              </Card>

              {/* Domain */}
              <Card>
                <SectionTitle icon={GlobeAltIcon} title={t('domainTitle')} subtitle={t('domainSubtitle')}
                  action={savedDomain && !domainDirty ? (domainVerified
                    ? <Badge tone="success" dot size="sm">{t('verifiedBadge')}</Badge>
                    : <Badge tone="warning" dot size="sm">{t('unverifiedBadge')}</Badge>) : undefined} />
                <Field label={t('domain')}>
                  <div className="flex gap-2">
                    <Input value={form.custom_domain} onChange={e => { set('custom_domain', e.target.value); setDnsStatus(null) }} placeholder="app.mycompany.com" dir="ltr" wrapperClassName="flex-1" className="flex-1" />
                    <Button variant="secondary" icon={MagnifyingGlassIcon} loading={dnsChecking} disabled={!form.custom_domain} onClick={checkDns}>{t('checkDns')}</Button>
                  </div>
                </Field>
                <div className="mt-3" aria-live="polite">
                  {dnsStatus === 'ok' && <Notice tone="success" icon={CheckCircleIcon}>{t('dnsOk')}</Notice>}
                  {dnsStatus === 'pending' && <Notice tone="warning" icon={ClockIcon}>{t('dnsPending')}</Notice>}
                  {dnsStatus === 'error' && <Notice tone="danger" icon={XCircleIcon}>{t('dnsError')}</Notice>}
                </div>

                <div className="mt-4 overflow-hidden rounded-card border border-line">
                  <p className="border-b border-line-soft bg-surface-2 px-4 py-2.5 text-sm font-medium text-ink">{t('addRecord')}</p>
                  <Table minWidth={420} dense caption={t('dnsRecord')} wrapperClassName="rounded-none border-0">
                    <THead><TR><TH>{t('th_type')}</TH><TH>{t('th_name')}</TH><TH>{t('th_value')}</TH><TH align="end"><span className="sr-only">{t('th_copy')}</span></TH></TR></THead>
                    <TBody>
                      <TR>
                        <TD><code className="font-mono text-ink">CNAME</code></TD>
                        <TD><code dir="ltr" className="font-mono text-ink">{hostName}</code></TD>
                        <TD><code dir="ltr" className="font-mono text-ink">{dnsTarget}</code></TD>
                        <TD align="end">{dnsTarget && <CopyButton text={dnsTarget} label={t('copyValue')} />}</TD>
                      </TR>
                    </TBody>
                  </Table>
                  {savedDomain && !domainDirty && (
                    <p className="border-t border-line-soft px-4 py-2 text-xs text-muted">{t('recordFullName', { name: savedDomain })}</p>
                  )}
                  <p className="border-t border-line-soft px-4 py-2.5 text-xs text-muted">{t('propagation')}</p>
                </div>
                {dns?.apex && <Notice tone="warning" className="mt-3">{t('apexNote', { zone: dns.zone })}</Notice>}
                {domainDirty && form.custom_domain ? (
                  <p className="mt-3 text-xs text-muted">{t('saveFirst')}</p>
                ) : verification ? (
                  <div className="mt-4 overflow-hidden rounded-card border border-warning/30">
                    <div className="flex items-start gap-3 border-b border-line-soft bg-warning-bg/50 px-4 py-3">
                      <ShieldCheckIcon className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink">{t('verifyTitle')}</p>
                        <p className="mt-0.5 text-xs text-muted">{t('verifyBody')}</p>
                      </div>
                    </div>
                    <Table minWidth={420} dense caption={t('verifyTitle')} wrapperClassName="rounded-none border-0">
                      <THead><TR><TH>{t('th_type')}</TH><TH>{t('th_name')}</TH><TH>{t('th_value')}</TH><TH align="end"><span className="sr-only">{t('th_copy')}</span></TH></TR></THead>
                      <TBody>
                        <TR>
                          <TD><code className="font-mono text-ink">TXT</code></TD>
                          <TD><code dir="ltr" className="break-all font-mono text-ink">{verification.host}</code></TD>
                          <TD><code dir="ltr" className="break-all font-mono text-ink">{verification.value}</code></TD>
                          <TD align="end"><CopyButton text={verification.value} label={t('copyValue')} /></TD>
                        </TR>
                      </TBody>
                    </Table>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft px-4 py-2.5">
                      <p className="text-xs text-muted">{t('recordFullName', { name: verification.name })}</p>
                      <Button size="sm" icon={ShieldCheckIcon} loading={verifyMut.isLoading} onClick={() => verifyMut.mutate()}>{t('verifyBtn')}</Button>
                    </div>
                  </div>
                ) : null}
                <Notice tone="warning" className="mt-3" title={t('cloudflareTitle')}>
                  {rich(t('cloudflareBody'), { mode: <strong dir="ltr">DNS only</strong> })}
                </Notice>
              </Card>

              {/* Support */}
              <Card>
                <SectionTitle icon={LifebuoyIcon} title={t('supportTitle')} subtitle={t('supportSubtitle')} />
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label={t('supportEmail')}>
                    <Input type="email" value={form.support_email} onChange={e => set('support_email', e.target.value)} placeholder="support@..." dir="ltr" />
                  </Field>
                  <Field label={t('supportWhatsapp')}>
                    <Input value={form.support_whatsapp} onChange={e => set('support_whatsapp', e.target.value)} placeholder="+201234567890" dir="ltr" />
                  </Field>
                </div>
              </Card>

              {/* Advanced */}
              <Card>
                <SectionTitle icon={AdjustmentsHorizontalIcon} title={t('advanced')} />
                <div className="space-y-4">
                  <Switch checked={!!form.hide_powered_by} onChange={v => set('hide_powered_by', v)}
                    label={t('hidePowered')} description={t('hidePoweredDesc')} />
                  <Field label={t('customCss')}>
                    <Textarea value={form.custom_css} onChange={e => set('custom_css', e.target.value)} rows={4} dir="ltr" placeholder=":root { --brand: #ff0000; }" className="font-mono text-xs" />
                  </Field>
                  <Field label={t('footerText')}>
                    <Input value={form.custom_footer} onChange={e => set('custom_footer', e.target.value)} placeholder={t('footerPlaceholder')} />
                  </Field>
                </div>
              </Card>
            </div>

            {/* Live preview */}
            <div className="space-y-3 lg:sticky lg:top-6">
              <p className="flex items-center gap-2 text-sm font-medium text-ink"><EyeIcon className="h-4 w-4 text-brand-ink" aria-hidden="true" />{t('livePreview')}</p>
              <div className="overflow-hidden rounded-panel border border-line shadow-hero" aria-label={t('brandPreview')} role="img">
                <div className="flex items-center gap-1.5 border-b border-black/5 bg-[#EEF3F2] px-3 py-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#F28B9B]" /><span className="h-2.5 w-2.5 rounded-full bg-[#F5C26B]" /><span className="h-2.5 w-2.5 rounded-full bg-[#8BE07A]" />
                  <span className="ms-2 flex-1 truncate rounded-md bg-white px-2 py-0.5 text-[11px] text-[#4A6668]" dir="ltr">{form.custom_domain || 'app.mycompany.com'}</span>
                </div>
                <div className="flex min-h-[15rem]" style={{ backgroundColor: isLight(hexColor(form.brand_secondary_color)) ? hexColor(form.brand_secondary_color) : '#F3F7F6' }}>
                  <div className="flex w-32 flex-col gap-2 bg-[#04282C] p-3">
                    <div className="mb-2 flex items-center gap-1.5">
                      {form.brand_logo && !logoError ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={form.brand_logo} alt="" onError={() => setLogoError(true)} className="h-6 w-6 rounded object-contain" />
                      ) : (
                        <span className="flex h-6 w-6 items-center justify-center rounded bg-white/25 text-[11px] font-bold text-white">{(form.brand_name || 'B')[0]}</span>
                      )}
                      <span className="truncate text-[11px] font-bold text-white" dir="auto">{form.brand_name || t('previewBrand')}</span>
                    </div>
                    {[HomeIcon, ChatBubbleLeftRightIcon, UsersIcon].map((I, i) => (
                      <span key={i} className={`flex items-center gap-1.5 rounded-md px-1.5 py-1 text-[10px] text-white ${i === 0 ? '' : 'opacity-80'}`}
                        style={i === 0 ? { backgroundColor: hexColor(form.brand_color) || '#00D46A' } : undefined}>
                        <I className="h-3 w-3" aria-hidden="true" /><span className="h-1.5 w-12 rounded-full bg-white/60" />
                      </span>
                    ))}
                    <span className="mt-auto text-center text-[8px] leading-tight text-white/70">
                      {form.custom_footer || (form.hide_powered_by ? '' : t('poweredBy'))}
                    </span>
                  </div>
                  <div className="flex flex-1 flex-col gap-2 p-3">
                    <span className="h-2.5 w-20 rounded-full bg-black/15" />
                    <div className="grid grid-cols-2 gap-2">
                      {[0, 1].map(i => <div key={i} className="h-12 rounded-lg bg-white shadow-sm" />)}
                    </div>
                    <div className="h-16 rounded-lg bg-white shadow-sm" />
                    <span className="mt-auto inline-flex w-fit rounded-md px-2.5 py-1 text-[10px] font-semibold text-white" style={{ backgroundColor: hexColor(form.brand_color) || '#00D46A' }}>{t('primaryButton')}</span>
                  </div>
                </div>
              </div>
              <p className="text-xs text-muted">{t('previewNote')}</p>
              {form.brand_logo && logoError && <p className="text-xs text-danger">{t('logoError')}</p>}
            </div>
          </div>
        )}
      </div>

      {/* Sticky save bar */}
      <div className="pointer-events-none sticky bottom-4 z-10 -mt-20 flex justify-end">
        <Button size="lg" className="pointer-events-auto shadow-hero" loading={saveMut.isLoading} disabled={isLoading || loadFailed} onClick={() => saveMut.mutate(form)}>{t('saveAll')}</Button>
      </div>
    </DashboardLayout>
  )
}
