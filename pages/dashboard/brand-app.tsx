import { useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useQuery } from 'react-query'
import {
  ArrowTopRightOnSquareIcon, BuildingStorefrontIcon, ClockIcon, DevicePhoneMobileIcon, DocumentTextIcon, ExclamationTriangleIcon,
  IdentificationIcon, LockClosedIcon, PaperAirplaneIcon, PhotoIcon, ServerStackIcon, SparklesIcon, SwatchIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Badge, Button, Card, CardHeader, EmptyState, Field, Input, PageHeader, Skeleton, Tabs, Textarea, cn } from '@/components/ui'
import type { Tone } from '@/components/ui'
import { apiError } from '@/components/settings/Shared'
import { PhoneMock, type MockView } from '@/components/whitelabel-migrate/PhoneMock'
import { Stepper } from '@/components/whitelabel-migrate/Stepper'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/whitelabel-migrate/brand-app'
import { LISTING_LANGS, LISTING_LIMITS, slugify, type Listing, type ListingLang } from '@/lib/brand-apps/brand'
import { checkAsset, type AssetKind } from '@/lib/brand-apps/assets'
import { MILESTONES, customerCanEdit, milestoneIndex } from '@/lib/brand-apps/status'
import { SectionHead } from '@/components/whitelabel-migrate/SectionHead'

type Key = keyof typeof messages.en
interface Req {
  id: string; status: string; status_note: string | null; app_name: string; short_name: string | null; slug: string; scheme: string
  ios_bundle_id: string; android_package: string; primary_color: string; accent_color: string; background_color: string
  api_base_url: string; support_email: string | null; privacy_url: string | null; store_option: 'own' | 'wabek'
  apple_team_id: string | null; apple_account_email: string | null; google_developer_name: string | null; google_account_email: string | null
  listing: Partial<Record<ListingLang, Listing>>; icon_url: string | null; splash_url: string | null
  icon_meta: { width?: number; height?: number; bytes?: number }; splash_meta: { width?: number; height?: number; bytes?: number }
  ios_store_url: string | null; android_store_url: string | null
}
interface Ev { id: string; kind: string; status: string | null; note: string | null; actor: string; created_at: string }

const EMPTY_LISTING: Listing = { title: '', subtitle: '', short: '', full: '', keywords: '' }
const blank = () => ({
  app_name: '', short_name: '', scheme: '', ios_bundle_id: '', android_package: '',
  primary_color: '#12B5BE', accent_color: '#8BE07A', background_color: '#021A1D',
  api_base_url: 'https://waabek.com', support_email: '', privacy_url: '', store_option: 'wabek' as 'own' | 'wabek',
  apple_team_id: '', apple_account_email: '', google_developer_name: '', google_account_email: '',
  listing: { en: { ...EMPTY_LISTING }, ar: { ...EMPTY_LISTING } } as Record<ListingLang, Listing>,
})
type Form = ReturnType<typeof blank>

const STATUS_TONE: Record<string, Tone> = { draft: 'neutral', requested: 'brand', changes_needed: 'warning', building: 'violet', in_review: 'info', live: 'success', rejected: 'danger' }

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)))
  return btoa(bin)
}

function ColorInput({ label, value, onChange, disabled, error }: { label: string; value: string; onChange: (v: string) => void; disabled?: boolean; error?: string }) {
  return (
    <Field label={label} error={error}>
      <div className="flex items-center gap-2">
        <label className={cn('relative h-11 w-11 shrink-0 overflow-hidden rounded-field border border-line-strong', !disabled && 'cursor-pointer')} style={{ backgroundColor: value }}>
          <span className="sr-only">{label}</span>
          <input type="color" disabled={disabled} value={/^#[0-9a-f]{6}$/i.test(value) ? value : '#000000'} onChange={e => onChange(e.target.value.toUpperCase())} className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
        </label>
        <Input value={value} disabled={disabled} onChange={e => onChange(e.target.value)} dir="ltr" className="font-mono" maxLength={7} aria-label={`${label} (HEX)`} />
      </div>
    </Field>
  )
}

export default function BrandAppPage() {
  const { t, fmtNumber, fmtDateTime, isRTL } = useT(messages)
  const { data, isLoading, error: loadError, refetch } = useQuery('brand-app', () => axios.get('/api/brand-apps').then(r => r.data as { allowed: boolean; request: Req | null; events: Ev[] }), { retry: 1 })
  const req = data?.request || null
  const [f, setF] = useState<Form>(blank)
  const [errors, setErrors] = useState<string[]>([])
  const [busy, setBusy] = useState<'save' | 'submit' | AssetKind | null>(null)
  const [assetErr, setAssetErr] = useState<Partial<Record<AssetKind, string[]>>>({})
  const [local, setLocal] = useState<Partial<Record<AssetKind, string>>>({})
  const [listingLang, setListingLang] = useState<ListingLang>('en')
  const [view, setView] = useState<MockView>('app')
  const iconRef = useRef<HTMLInputElement>(null)
  const splashRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!req) return
    setF({
      app_name: req.app_name, short_name: req.short_name || '', scheme: req.scheme, ios_bundle_id: req.ios_bundle_id, android_package: req.android_package,
      primary_color: req.primary_color, accent_color: req.accent_color, background_color: req.background_color, api_base_url: req.api_base_url,
      support_email: req.support_email || '', privacy_url: req.privacy_url || '', store_option: req.store_option,
      apple_team_id: req.apple_team_id || '', apple_account_email: req.apple_account_email || '', google_developer_name: req.google_developer_name || '', google_account_email: req.google_account_email || '',
      listing: { en: { ...EMPTY_LISTING, ...(req.listing?.en || {}) }, ar: { ...EMPTY_LISTING, ...(req.listing?.ar || {}) } },
    })
  }, [req])

  const editable = !req || customerCanEdit(req.status)
  const set = <K extends keyof Form>(k: K, v: Form[K]) => { setF(p => ({ ...p, [k]: v })); setErrors(e => e.filter(x => x !== k)) }
  const setListing = (k: keyof Listing, v: string) => { setF(p => ({ ...p, listing: { ...p.listing, [listingLang]: { ...p.listing[listingLang], [k]: v } } })); setErrors(e => e.filter(x => x !== 'listing')) }
  const err = (k: string, msg?: Key) => (errors.includes(k) ? t(msg || 'fix_fields') : undefined)

  const save = async (): Promise<boolean> => {
    setBusy('save')
    try {
      const r = await axios.put('/api/brand-apps', { ...f, slug: req?.slug || slugify(f.app_name) })
      setErrors([]); toast.success(t('saved')); await refetch()
      return !!r.data
    } catch (e) {
      const d = (e as { response?: { data?: { code?: string; fields?: string[] } } })?.response?.data
      if (d?.code === 'invalid_fields') { setErrors(d.fields || []); toast.error(t('fix_fields')) }
      else if (d?.code === 'id_taken') { setErrors(['ios_bundle_id', 'android_package']); toast.error(t('id_taken')) }
      else if (d?.code === 'limit_reached') toast.error(t('limit_reached'))
      else toast.error(apiError(e))
      return false
    } finally { setBusy(null) }
  }

  const submit = async () => {
    if (!(await save())) return
    setBusy('submit')
    try {
      await axios.post('/api/brand-apps', { action: 'submit' })
      toast.success(t('submitted')); refetch()
    } catch (e) {
      const d = (e as { response?: { data?: { code?: string; fields?: string[] } } })?.response?.data
      if (d?.code === 'missing_assets') toast.error(t('missing_assets'))
      else if (d?.code === 'invalid_fields') { setErrors(d.fields || []); toast.error(t('fix_fields')) }
      else toast.error(apiError(e))
    } finally { setBusy(null) }
  }

  const upload = async (kind: AssetKind, file: File) => {
    const buf = await file.arrayBuffer()
    const { errors: errs } = checkAsset(kind, new Uint8Array(buf))
    setAssetErr(p => ({ ...p, [kind]: errs }))
    if (errs.length) return
    setBusy(kind)
    const url = URL.createObjectURL(file)
    try {
      await axios.post('/api/brand-apps/asset', { kind, file_base64: toBase64(buf) })
      setLocal(p => ({ ...p, [kind]: url }))
      refetch()
    } catch (e) {
      URL.revokeObjectURL(url)
      const d = (e as { response?: { data?: { errors?: string[] } } })?.response?.data
      if (d?.errors?.length) setAssetErr(p => ({ ...p, [kind]: d.errors! }))
      else toast.error(apiError(e))
    } finally { setBusy(null) }
  }

  const brand = useMemo(() => ({
    name: f.app_name || t('app_name'), shortName: f.short_name || f.app_name || t('app_name'),
    primary: /^#[0-9a-f]{6}$/i.test(f.primary_color) ? f.primary_color : '#12B5BE',
    accent: /^#[0-9a-f]{6}$/i.test(f.accent_color) ? f.accent_color : '#8BE07A',
    background: /^#[0-9a-f]{6}$/i.test(f.background_color) ? f.background_color : '#021A1D',
    icon: local.icon || req?.icon_url || null, splash: local.splash || req?.splash_url || null,
  }), [f, local, req, t])

  const listing = f.listing[listingLang]
  const ms = req ? milestoneIndex(req.status) : -1
  const alert = req?.status === 'changes_needed' || req?.status === 'rejected'

  const assetBox = (kind: AssetKind) => {
    const meta = kind === 'icon' ? req?.icon_meta : req?.splash_meta
    const src = kind === 'icon' ? brand.icon : brand.splash
    const ref = kind === 'icon' ? iconRef : splashRef
    const errs = assetErr[kind] || []
    return (
      <div className="flex gap-4 rounded-card border border-line-soft p-4">
        <span className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-line-soft" style={kind === 'splash' ? { backgroundColor: brand.background } : undefined}>
          {src
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={src} alt="" className={kind === 'icon' ? 'h-full w-full object-cover' : 'h-12 w-12 object-contain'} />
            : <PhotoIcon className="h-8 w-8 text-faint" aria-hidden="true" />}
        </span>
        <div className="min-w-0 flex-1 space-y-2">
          <p className="font-medium text-ink">{t(kind)}</p>
          <p className="text-xs text-muted">{t(kind === 'icon' ? 'icon_rules' : 'splash_rules')}</p>
          {meta?.width ? <p className="text-xs text-muted tabular" dir="ltr">{t('asset_meta', { w: meta.width, h: meta.height || 0, kb: fmtNumber(Math.round((meta.bytes || 0) / 1024)) })}</p> : null}
          {errs.length > 0 && <ul role="alert" className="space-y-0.5 text-xs text-danger">{errs.map(e => <li key={e}>{t(`e_${e}` as Key)}</li>)}</ul>}
          <input ref={ref} type="file" accept="image/png" className="sr-only" onChange={e => { const fl = e.target.files?.[0]; if (fl) upload(kind, fl); e.target.value = '' }} />
          <Button size="sm" variant="secondary" disabled={!req || !editable || !!busy} loading={busy === kind} onClick={() => ref.current?.click()}>
            {busy === kind ? t('uploading') : src ? t('replace') : t('upload')}
          </Button>
          {!req && <p className="text-xs text-muted">{t('save_first')}</p>}
        </div>
      </div>
    )
  }

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="space-y-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('description')}
          actions={req ? <Badge tone={STATUS_TONE[req.status] || 'neutral'} dot>{t(`st_${req.status}` as Key)}</Badge> : undefined} />

        {isLoading ? (
          <div className="grid gap-6 lg:grid-cols-[1fr_380px]"><Skeleton className="h-[640px] rounded-card" /><Skeleton className="h-[420px] rounded-card" /></div>
        ) : loadError ? (
          <EmptyState variant="card" icon={ExclamationTriangleIcon} title={t('load_error')} action={<Button variant="secondary" onClick={() => refetch()}>{t('retry')}</Button>} />
        ) : !data?.allowed ? (
          <EmptyState variant="card" icon={LockClosedIcon} title={t('locked_title')} description={t('locked_desc')}
            action={<Button variant="dark" icon={SparklesIcon} href="/dashboard/billing">{t('upgrade')}</Button>} />
        ) : (
          <>
            {req && req.status !== 'draft' && (
              <Card>
                <CardHeader icon={ClockIcon} title={t('status_title')} />
                <div className="mt-5"><Stepper label={t('status_title')} steps={MILESTONES.map(m => t(`ms_${m}` as Key))} active={Math.max(0, ms)} alert={alert} /></div>
                {(req.status_note || alert) && (
                  <div className={cn('mt-5 rounded-card p-4 text-sm', alert ? 'bg-warning-bg text-warning' : 'bg-chip text-chip-ink')}>
                    {req.status_note && <><p className="font-semibold">{t('team_note')}</p><p className="mt-1 whitespace-pre-line" dir="auto">{req.status_note}</p></>}
                    {req.status === 'changes_needed' && <p className={cn(req.status_note && 'mt-2')}>{t('changes_needed_hint')}</p>}
                  </div>
                )}
                {(req.ios_store_url || req.android_store_url) && (
                  <div className="mt-5 flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-ink">{t('store_links')}</span>
                    {req.ios_store_url && <Button size="sm" variant="secondary" iconEnd={ArrowTopRightOnSquareIcon} href={req.ios_store_url} target="_blank" rel="noopener noreferrer">{t('app_store')}</Button>}
                    {req.android_store_url && <Button size="sm" variant="secondary" iconEnd={ArrowTopRightOnSquareIcon} href={req.android_store_url} target="_blank" rel="noopener noreferrer">{t('google_play')}</Button>}
                  </div>
                )}
              </Card>
            )}
            {!editable && <p className="rounded-card bg-surface-2 p-3 text-sm text-muted">{t('locked')}</p>}

            <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
              <fieldset disabled={!editable} className="min-w-0 space-y-6">
                <Card>
                  <SectionHead icon={IdentificationIcon} title={t('sec_identity')} description={t('sec_identity_desc')} />
                  <div className="mt-5 grid gap-4 sm:grid-cols-2">
                    <Field label={t('app_name')} hint={t('app_name_hint')} error={err('app_name')} required>
                      <Input dir="auto" value={f.app_name} maxLength={30} onChange={e => set('app_name', e.target.value)} />
                    </Field>
                    <Field label={t('short_name')} hint={t('short_name_hint')} error={err('short_name')}>
                      <Input dir="auto" value={f.short_name} maxLength={12} onChange={e => set('short_name', e.target.value)} />
                    </Field>
                    <Field label={t('ios_bundle_id')} hint={t('ids_hint')} error={err('ios_bundle_id')} required>
                      <Input dir="ltr" className="font-mono" value={f.ios_bundle_id} maxLength={155} placeholder="com.yourcompany.chat" onChange={e => set('ios_bundle_id', e.target.value.trim())} />
                    </Field>
                    <Field label={t('android_package')} hint={t('ids_hint')} error={err('android_package')} required>
                      <Input dir="ltr" className="font-mono" value={f.android_package} maxLength={155} placeholder="com.yourcompany.chat" onChange={e => set('android_package', e.target.value.trim().toLowerCase())} />
                    </Field>
                    <Field label={t('scheme')} hint={t('scheme_hint')} error={err('scheme')}>
                      <Input dir="ltr" className="font-mono" value={f.scheme} maxLength={30} placeholder={slugify(f.app_name || 'app').replace(/-/g, '')} onChange={e => set('scheme', e.target.value.toLowerCase().replace(/[^a-z0-9]/g, ''))} />
                    </Field>
                  </div>
                </Card>

                <Card>
                  <SectionHead icon={SwatchIcon} title={t('sec_colors')} description={t('sec_colors_desc')} />
                  <div className="mt-5 grid gap-4 sm:grid-cols-3">
                    <ColorInput label={t('primary_color')} value={f.primary_color} disabled={!editable} onChange={v => set('primary_color', v)} error={err('primary_color')} />
                    <ColorInput label={t('accent_color')} value={f.accent_color} disabled={!editable} onChange={v => set('accent_color', v)} error={err('accent_color')} />
                    <ColorInput label={t('background_color')} value={f.background_color} disabled={!editable} onChange={v => set('background_color', v)} error={err('background_color')} />
                  </div>
                </Card>

                <Card>
                  <SectionHead icon={PhotoIcon} title={t('sec_assets')} description={t('sec_assets_desc')} />
                  <div className="mt-5 grid gap-4 xl:grid-cols-2">{assetBox('icon')}{assetBox('splash')}</div>
                </Card>

                <Card>
                  <SectionHead icon={ServerStackIcon} title={t('sec_server')} description={t('sec_server_desc')} />
                  <div className="mt-5 grid gap-4 sm:grid-cols-2">
                    <Field label={t('api_base_url')} hint={t('api_base_url_hint')} error={err('api_base_url')} className="sm:col-span-2">
                      <Input dir="ltr" value={f.api_base_url} onChange={e => set('api_base_url', e.target.value.trim())} />
                    </Field>
                    <Field label={t('support_email')} error={err('support_email')}>
                      <Input dir="ltr" type="email" value={f.support_email} onChange={e => set('support_email', e.target.value.trim())} />
                    </Field>
                    <Field label={t('privacy_url')} hint={t('privacy_url_hint')} error={err('privacy_url')}>
                      <Input dir="ltr" value={f.privacy_url} placeholder="https://" onChange={e => set('privacy_url', e.target.value.trim())} />
                    </Field>
                  </div>
                </Card>

                <Card>
                  <SectionHead icon={BuildingStorefrontIcon} title={t('sec_store')} description={t('sec_store_desc')} />
                  <div className="mt-5 grid gap-3 md:grid-cols-2" role="radiogroup" aria-label={t('sec_store')}>
                    {(['own', 'wabek'] as const).map(o => (
                      <button key={o} type="button" role="radio" aria-checked={f.store_option === o} onClick={() => set('store_option', o)}
                        className={cn('rounded-card border p-4 text-start transition disabled:cursor-not-allowed', f.store_option === o ? 'border-brand-teal bg-chip' : 'border-line hover:border-line-strong hover:bg-surface-2')}>
                        <p className="font-semibold text-ink">{t(o === 'own' ? 'store_own' : 'store_wabek')}</p>
                        <p className="mt-1 text-sm text-body">{t(o === 'own' ? 'store_own_desc' : 'store_wabek_desc')}</p>
                        <ul className="mt-3 list-disc space-y-1 ps-4 text-xs text-muted">
                          {t(o === 'own' ? 'store_own_req' : 'store_wabek_req').split(' · ').map(line => <li key={line}>{line}</li>)}
                        </ul>
                      </button>
                    ))}
                  </div>
                  {f.store_option === 'own' && (
                    <div className="mt-5 grid gap-4 sm:grid-cols-2">
                      <Field label={t('apple_team_id')} hint={t('apple_team_id_hint')} error={err('apple_team_id')} required>
                        <Input dir="ltr" className="font-mono" maxLength={10} value={f.apple_team_id} onChange={e => set('apple_team_id', e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} />
                      </Field>
                      <Field label={t('apple_account_email')} error={err('apple_account_email')} required>
                        <Input dir="ltr" type="email" value={f.apple_account_email} onChange={e => set('apple_account_email', e.target.value.trim())} />
                      </Field>
                      <Field label={t('google_developer_name')} error={err('google_developer_name')} required>
                        <Input dir="auto" maxLength={100} value={f.google_developer_name} onChange={e => set('google_developer_name', e.target.value)} />
                      </Field>
                      <Field label={t('google_account_email')} error={err('google_account_email')} required>
                        <Input dir="ltr" type="email" value={f.google_account_email} onChange={e => set('google_account_email', e.target.value.trim())} />
                      </Field>
                    </div>
                  )}
                </Card>

                <Card>
                  <SectionHead icon={DocumentTextIcon} title={t('sec_listing')} description={t('sec_listing_desc')} />
                  <div className="mt-4">
                    <Tabs variant="segmented" value={listingLang} onChange={v => setListingLang(v as ListingLang)} tabs={LISTING_LANGS.map(l => ({ id: l, label: t(`lang_${l}` as Key) }))} />
                  </div>
                  {errors.includes('listing') && <p role="alert" className="mt-3 text-sm text-danger">{t('fix_fields')}</p>}
                  <div className="mt-4 grid gap-4 sm:grid-cols-2" dir={listingLang === 'ar' ? 'rtl' : 'ltr'} lang={listingLang}>
                    {(['title', 'subtitle', 'short', 'keywords'] as const).map(k => (
                      <Field key={k} label={t(`l_${k}` as Key)} hint={t('chars', { n: listing[k].length, max: LISTING_LIMITS[k] })} className={k === 'short' || k === 'keywords' ? 'sm:col-span-2' : undefined}>
                        <Input value={listing[k]} maxLength={LISTING_LIMITS[k]} onChange={e => setListing(k, e.target.value)} />
                      </Field>
                    ))}
                    <Field label={t('l_full')} hint={t('chars', { n: fmtNumber(listing.full.length), max: fmtNumber(LISTING_LIMITS.full) })} className="sm:col-span-2">
                      <Textarea rows={6} value={listing.full} maxLength={LISTING_LIMITS.full} onChange={e => setListing('full', e.target.value)} />
                    </Field>
                  </div>
                </Card>
              </fieldset>

              <div className="space-y-6 lg:sticky lg:top-24">
                <Card>
                  <CardHeader icon={DevicePhoneMobileIcon} title={t('preview')} />
                  <p className="mt-2 text-sm text-muted">{t('preview_desc')}</p>
                  <div className="mt-4">
                    <Tabs variant="segmented" fullWidth value={view} onChange={v => setView(v as MockView)}
                      tabs={(['launch', 'home', 'app'] as const).map(v => ({ id: v, label: t(`pv_${v}` as Key) }))} />
                  </div>
                  <div className="mt-5">
                    <PhoneMock view={view} rtl={isRTL} brand={brand} labels={{ launch: t('pv_launch'), home: t('pv_home'), app: t('pv_app'), inbox: t('pv_inbox'), sampleName: t('pv_sample_name'), sampleMsg: t('pv_sample_msg'), noIcon: t('pv_no_icon') }} />
                  </div>
                </Card>
                {editable && (
                  <Card>
                    <p className="text-sm text-muted">{t('submit_hint')}</p>
                    <div className="mt-4 flex flex-col gap-2">
                      <Button icon={PaperAirplaneIcon} loading={busy === 'submit'} disabled={!!busy || !req} onClick={submit}>{t('submit')}</Button>
                      <Button variant="secondary" loading={busy === 'save'} disabled={!!busy} onClick={save}>{t('save')}</Button>
                    </div>
                  </Card>
                )}
                {req && (
                  <Card>
                    <CardHeader icon={ClockIcon} title={t('history')} />
                    {!data.events.length ? <p className="mt-3 text-sm text-muted">{t('history_empty')}</p> : (
                      <ol className="mt-4 space-y-3">
                        {data.events.map(e => (
                          <li key={e.id} className="border-s-2 border-line ps-3">
                            <p className="text-sm text-ink">{e.kind === 'status' && e.status ? t('ev_status', { status: t(`st_${e.status}` as Key) }) : t('ev_note')}</p>
                            {e.note && <p className="mt-0.5 whitespace-pre-line text-sm text-body" dir="auto">{e.note}</p>}
                            <p className="mt-0.5 text-xs text-muted">{t(`by_${e.actor}` as Key)} · {fmtDateTime(e.created_at)}</p>
                          </li>
                        ))}
                      </ol>
                    )}
                  </Card>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </DashboardLayout>
  )
}
