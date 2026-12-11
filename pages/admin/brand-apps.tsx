import { useEffect, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useQuery } from 'react-query'
import {
  ArrowTopRightOnSquareIcon, CommandLineIcon, DevicePhoneMobileIcon, KeyIcon, PlayIcon,
} from '@heroicons/react/24/outline'
import AdminLayout from '@/components/layout/AdminLayout'
import { Badge, Button, Card, CardHeader, Checkbox, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, Switch, Table, TBody, TD, TH, THead, TR, Tabs, Textarea, cn } from '@/components/ui'
import type { Tone } from '@/components/ui'
import { useAdminT } from '@/components/admin/i18n'
import { CopyButton, ErrorState, Notice } from '@/components/admin/shared'
import { apiError } from '@/components/settings/Shared'
import messages from '@/locales/dashboard/whitelabel-migrate/admin-brand-apps'
import { ADMIN_TRANSITIONS, BRAND_APP_STATUSES, type BrandAppStatus } from '@/lib/brand-apps/status'
import { SectionHead } from '@/components/whitelabel-migrate/SectionHead'

type Key = keyof typeof messages.en
const TONE: Record<string, Tone> = { draft: 'neutral', requested: 'brand', changes_needed: 'warning', building: 'violet', in_review: 'info', live: 'success', rejected: 'danger' }
interface Owner { email: string | null; name: string | null }
interface Row {
  id: string; brand_key: string; app_name: string; status: string; store_option: string; primary_color: string; ios_bundle_id: string; android_package: string
  updated_at: string; last_build_at: string | null; build_count: number; owner: Owner | null
}
interface Detail extends Row {
  short_name: string | null; accent_color: string; background_color: string; api_base_url: string; support_email: string | null; privacy_url: string | null
  apple_team_id: string | null; apple_account_email: string | null; google_developer_name: string | null; google_account_email: string | null
  listing: Record<string, Record<string, string>>; icon_url: string | null; splash_url: string | null; status_note: string | null
  ios_store_url: string | null; android_store_url: string | null; last_build_run_url: string | null
}
interface Ev { id: string; kind: string; status: string | null; note: string | null; internal: boolean; actor: string; created_at: string }
interface Build { dispatch: boolean; secret: boolean }

export default function AdminBrandAppsPage() {
  const { t, fmtNumber, fmtRelative } = useAdminT(messages)
  const [filter, setFilter] = useState('all')
  const [openId, setOpenId] = useState<string | null>(null)
  const { data, isLoading, error, refetch } = useQuery(['admin-brand-apps', filter], () =>
    axios.get('/api/admin/brand-apps', { params: filter === 'all' ? {} : { status: filter } }).then(r => r.data as { items: Row[]; counts: Record<string, number>; build: Build }), { keepPreviousData: true })
  const total = Object.values(data?.counts || {}).reduce((a, b) => a + b, 0)

  return (
    <AdminLayout title={t('page_title')}>
      <div className="space-y-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('description')}>
          <Tabs variant="pills" value={filter} onChange={setFilter} className="mt-4"
            tabs={[{ id: 'all', label: t('all'), count: total }, ...BRAND_APP_STATUSES.filter(s => s !== 'draft').map(s => ({ id: s, label: t(`st_${s}` as Key), count: data?.counts?.[s] || 0 }))]} />
        </PageHeader>
        {isLoading ? <Skeleton className="h-80 w-full rounded-card" /> : error ? <ErrorState title={t('load_error')} onRetry={() => refetch()} /> : !data?.items.length ? (
          <EmptyState variant="card" icon={DevicePhoneMobileIcon} title={t('empty')} description={t('empty_desc')} />
        ) : (
          <Card padding="none">
            <Table minWidth={760}>
              <THead><TR><TH>{t('col_app')}</TH><TH>{t('col_owner')}</TH><TH>{t('col_store')}</TH><TH>{t('col_status')}</TH><TH>{t('col_updated')}</TH></TR></THead>
              <TBody>
                {data.items.map(r => (
                  <TR key={r.id} onClick={() => setOpenId(r.id)} className="cursor-pointer">
                    <TD sub={<span dir="ltr" className="font-mono text-xs">{r.ios_bundle_id}</span>}>
                      <span className="flex items-center gap-2"><span className="h-3 w-3 rounded-full ring-1 ring-black/10" style={{ backgroundColor: r.primary_color }} aria-hidden="true" />
                        <button type="button" className="font-medium text-ink hover:underline" onClick={e => { e.stopPropagation(); setOpenId(r.id) }} dir="auto">{r.app_name}</button></span>
                    </TD>
                    <TD sub={<span dir="ltr">{r.owner?.email}</span>}><span dir="auto">{r.owner?.name || t('none')}</span></TD>
                    <TD>{t(r.store_option === 'own' ? 'store_own' : 'store_wabek')}</TD>
                    <TD><Badge size="sm" tone={TONE[r.status] || 'neutral'} dot>{t(`st_${r.status}` as Key)}</Badge></TD>
                    <TD className="whitespace-nowrap text-muted">{fmtRelative(r.updated_at)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </Card>
        )}
      </div>
      <DetailModal id={openId} onClose={() => setOpenId(null)} onChanged={() => refetch()} fmtNumber={fmtNumber} />
    </AdminLayout>
  )
}

function DetailModal({ id, onClose, onChanged, fmtNumber }: { id: string | null; onClose: () => void; onChanged: () => void; fmtNumber: (n: number) => string }) {
  const { t, fmtDateTime, fmtRelative } = useAdminT(messages)
  const { data, isLoading, error, refetch } = useQuery(['admin-brand-app', id], () => axios.get(`/api/admin/brand-apps/${id}`).then(r => r.data as { request: Detail; events: Ev[]; brand_json: Record<string, unknown>; build: Build }), { enabled: !!id })
  const r = data?.request
  const [status, setStatus] = useState('')
  const [note, setNote] = useState('')
  const [internal, setInternal] = useState(false)
  const [ios, setIos] = useState('')
  const [android, setAndroid] = useState('')
  const [platform, setPlatform] = useState('both')
  const [upload, setUpload] = useState(false)
  const [busy, setBusy] = useState<'save' | 'build' | null>(null)
  useEffect(() => { if (r) { setStatus(r.status); setNote(''); setInternal(false); setIos(r.ios_store_url || ''); setAndroid(r.android_store_url || '') } }, [r])

  const save = async () => {
    setBusy('save')
    try {
      await axios.patch(`/api/admin/brand-apps/${id}`, { status, note, internal, ios_store_url: ios, android_store_url: android })
      toast.success(t('saved')); refetch(); onChanged()
    } catch (e) { toast.error(apiError(e)) }
    finally { setBusy(null) }
  }
  const build = async () => {
    setBusy('build')
    try {
      const res = await axios.post(`/api/admin/brand-apps/${id}`, { action: 'build', platform, upload })
      toast.success(t('build_started'))
      if (res.data?.actions_url) window.open(res.data.actions_url, '_blank', 'noopener')
      refetch()
    } catch (e) { toast.error(apiError(e)) }
    finally { setBusy(null) }
  }

  const k = r?.brand_key || ''
  const secrets = r ? [`BRAND_${k}_ANDROID_KEYSTORE_BASE64`, `BRAND_${k}_ANDROID_STORE_PASSWORD`, `BRAND_${k}_ANDROID_KEY_ALIAS`, `BRAND_${k}_ANDROID_KEY_PASSWORD`, `BRAND_${k}_GOOGLE_SERVICES_JSON`,
    ...(r.store_option === 'own' ? [`BRAND_${k}_ASC_KEY_ID`, `BRAND_${k}_ASC_ISSUER_ID`, `BRAND_${k}_ASC_KEY_P8`, `BRAND_${k}_PLAY_SERVICE_ACCOUNT_JSON`] : [])] : []
  const buildable = r && ['requested', 'building', 'in_review', 'live'].includes(r.status)
  const configured = data?.build.dispatch && data?.build.secret
  const next = r ? [r.status, ...ADMIN_TRANSITIONS[r.status as BrandAppStatus] || []] : []

  const row = (label: string, value: React.ReactNode) => (
    <div className="grid grid-cols-[110px_minmax(0,1fr)] gap-3 py-1.5 text-sm sm:grid-cols-[140px_minmax(0,1fr)]"><dt className="text-muted">{label}</dt><dd className="min-w-0 break-words text-ink">{value || t('none')}</dd></div>
  )

  return (
    <Modal open={!!id} onClose={onClose} size="xl" icon={DevicePhoneMobileIcon} title={r?.app_name || t('details')}
      description={r ? <span dir="ltr">{r.owner?.email}</span> : undefined} footer={<Button variant="secondary" onClick={onClose}>{t('close')}</Button>}>
      {isLoading ? <Skeleton className="h-96 w-full rounded-card" /> : error || !r ? <ErrorState title={t('load_error')} onRetry={() => refetch()} /> : (
        <div className="grid gap-6 lg:grid-cols-2 [&>*]:min-w-0">
          <div className="min-w-0 space-y-5">
            <section>
              <h3 className="eyebrow mb-2">{t('identity')}</h3>
              <dl className="divide-y divide-line-soft">
                {row(t('col_status'), <Badge size="sm" tone={TONE[r.status]} dot>{t(`st_${r.status}` as Key)}</Badge>)}
                {row(t('ids'), <span dir="ltr" className="break-all font-mono text-xs">{r.ios_bundle_id} · {r.android_package}</span>)}
                {row(t('brand_key'), <span dir="ltr" className="font-mono text-xs">BRAND_{r.brand_key}_*</span>)}
                {row(t('colors'), <span className="flex flex-wrap gap-2">{[r.primary_color, r.accent_color, r.background_color].map(c => <span key={c} className="flex items-center gap-1 font-mono text-xs" dir="ltr"><span className="h-4 w-4 rounded ring-1 ring-black/10" style={{ backgroundColor: c }} />{c}</span>)}</span>)}
                {row(t('assets'), <span className="flex gap-3">
                  {r.icon_url && <a href={r.icon_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1">{/* eslint-disable-next-line @next/next/no-img-element */}<img src={r.icon_url} alt="" className="h-8 w-8 rounded-lg" />{t('open_file')}</a>}
                  {r.splash_url && <a href={r.splash_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-lg px-1" style={{ backgroundColor: r.background_color }}>{/* eslint-disable-next-line @next/next/no-img-element */}<img src={r.splash_url} alt="" className="h-8 w-8 object-contain" /></a>}
                </span>)}
                {row(t('server'), <span dir="ltr" className="break-all">{r.api_base_url}</span>)}
                {row(t('support'), <span dir="ltr">{r.support_email}</span>)}
                {row(t('privacy'), r.privacy_url && <a href={r.privacy_url} target="_blank" rel="noopener noreferrer" dir="ltr" className="break-all">{r.privacy_url}</a>)}
                {row(t('accounts'), r.store_option === 'own'
                  ? <span className="space-y-0.5"><span className="block">{t('apple')}: <span dir="ltr">{r.apple_team_id} · {r.apple_account_email}</span></span><span className="block">{t('google')}: <span dir="auto">{r.google_developer_name}</span> · <span dir="ltr">{r.google_account_email}</span></span></span>
                  : t('store_wabek'))}
              </dl>
            </section>
            <section>
              <h3 className="eyebrow mb-2">{t('listing')}</h3>
              {Object.entries(r.listing || {}).map(([lang, l]) => (
                <div key={lang} className="mb-2 rounded-card bg-surface-2 p-3 text-sm" dir={lang === 'ar' ? 'rtl' : 'ltr'} lang={lang}>
                  <p className="font-semibold text-ink">{l.title} <span className="text-xs font-normal text-muted">{l.subtitle}</span></p>
                  {l.short && <p className="mt-1 text-body">{l.short}</p>}
                  {l.full && <p className="mt-1 line-clamp-4 whitespace-pre-line text-xs text-muted">{l.full}</p>}
                </div>
              ))}
            </section>
            <section>
              <h3 className="eyebrow mb-2">{t('history')}</h3>
              <ol className="space-y-2">
                {data!.events.map(e => (
                  <li key={e.id} className={cn('border-s-2 ps-3 text-sm', e.internal ? 'border-violet/50' : 'border-line')}>
                    <p className="text-ink">{e.kind === 'status' && e.status ? t('ev_status', { status: t(`st_${e.status}` as Key) }) : e.kind === 'build' ? t('ev_build') : t('ev_note')}</p>
                    {e.note && <p className="whitespace-pre-line text-body" dir="auto">{e.note}</p>}
                    <p className="text-xs text-muted">{t(`by_${e.actor}` as Key)} · {fmtDateTime(e.created_at)}</p>
                  </li>
                ))}
              </ol>
            </section>
          </div>

          <div className="space-y-5">
            <Card>
              <div className="space-y-4">
                <Field label={t('move_to')}>
                  <Select value={status} onChange={e => setStatus(e.target.value)} options={next.map(s => ({ value: s, label: t(`st_${s}` as Key) }))} />
                </Field>
                <Field label={t('note')} hint={t('note_hint')}><Textarea rows={3} value={note} maxLength={2000} onChange={e => setNote(e.target.value)} /></Field>
                <Checkbox checked={internal} onChange={e => setInternal(e.target.checked)} label={t('internal')} />
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label={t('ios_store_url')}><Input dir="ltr" value={ios} placeholder="https://apps.apple.com/…" onChange={e => setIos(e.target.value)} /></Field>
                  <Field label={t('android_store_url')}><Input dir="ltr" value={android} placeholder="https://play.google.com/…" onChange={e => setAndroid(e.target.value)} /></Field>
                </div>
                <Button onClick={save} loading={busy === 'save'} disabled={!!busy}>{t('save')}</Button>
              </div>
            </Card>
            <Card>
              <SectionHead icon={CommandLineIcon} title={t('build')} description={t('build_desc')} />
              <div className="mt-4 space-y-4">
                {!configured && <Notice tone="warning">{t('build_not_configured')}</Notice>}
                {!buildable && <Notice tone="info">{t('build_needs_submit')}</Notice>}
                <Field label={t('platform')}>
                  <Select value={platform} onChange={e => setPlatform(e.target.value)} options={['both', 'android', 'ios'].map(p => ({ value: p, label: t(`p_${p}` as Key) }))} />
                </Field>
                <Switch checked={upload} onChange={setUpload} label={t('upload_stores')} size="sm" />
                <div className="flex flex-wrap items-center gap-3">
                  <Button icon={PlayIcon} variant="dark" onClick={build} loading={busy === 'build'} disabled={!!busy || !configured || !buildable}>{t('run_build')}</Button>
                  {r.last_build_at && <span className="text-xs text-muted">{t('last_build', { when: fmtRelative(r.last_build_at), n: fmtNumber(r.build_count) })}</span>}
                  {r.last_build_run_url && <a className="inline-flex items-center gap-1 text-xs" href={r.last_build_run_url} target="_blank" rel="noopener noreferrer">{t('run_link')}<ArrowTopRightOnSquareIcon className="h-3.5 w-3.5" aria-hidden="true" /></a>}
                </div>
              </div>
            </Card>
            <Card>
              <SectionHead icon={KeyIcon} title={t('secrets_title')} description={t('secrets_desc')} />
              <ul className="mt-3 space-y-1" dir="ltr">
                {secrets.map(s => <li key={s} className="flex items-center justify-between gap-2 rounded-lg bg-surface-2 px-2.5 py-1.5 font-mono text-xs text-ink"><span className="truncate">{s}</span><CopyButton text={s} /></li>)}
              </ul>
            </Card>
            <Card>
              <div className="flex items-center justify-between gap-2"><h3 className="font-semibold text-ink">{t('brand_json')}</h3><CopyButton text={JSON.stringify(data!.brand_json, null, 2)} size="sm" label={t('copy')} /></div>
              <pre dir="ltr" className="mt-3 max-h-72 overflow-auto rounded-card bg-[#021A1D] p-3 text-[11px] leading-relaxed text-[#EAF7F5]">{JSON.stringify(data!.brand_json, null, 2)}</pre>
            </Card>
          </div>
        </div>
      )}
    </Modal>
  )
}
