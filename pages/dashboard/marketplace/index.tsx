import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowPathIcon, ArrowTopRightOnSquareIcon, CheckBadgeIcon, CheckCircleIcon, ClockIcon, LifebuoyIcon, LockClosedIcon, PuzzlePieceIcon,
  ShieldCheckIcon, Squares2X2Icon, TrashIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import {
  Badge, Button, Card, Checkbox, ConfirmDialog, EmptyState, Modal, PageHeader, SearchInput, Select, Skeleton, Tabs, Textarea, cn,
} from '@/components/ui'
import { PgLoadState, ViewOnlyNote, pgError } from '@/components/platform-growth/shared'
import { AppIcon, StarInput, Stars, scopeLabel, useMktCodes, usePrice, type PublicApp } from '@/components/platform-growth/marketplace/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/platform-growth/marketplace'
import { MKT_CATEGORIES, localized } from '@/lib/platform-growth/marketplace/core'
import { Notice } from '@/components/settings/Shared'
import { usePaymentReturn } from '@/hooks/usePaymentReturn'

interface Install { id: string; status: 'active' | 'pending_payment'; granted_scopes: string[]; installed_at: string; connected: boolean; suspended?: boolean; webhook_status: number | null; app: PublicApp }
interface Review { app_id: string; rating: number; comment: string | null }
interface Data { apps: PublicApp[]; installs: Install[]; reviews: Review[]; installed_app_ids: string[]; limit: number; used: number }

export default function MarketplacePage() {
  const { t, fmtNumber } = useT(messages)
  const router = useRouter()
  const canEdit = usePermissions().can('apps', 'edit')
  const [tab, setTab] = useState<'browse' | 'installed'>('browse')
  const [q, setQ] = useState('')
  const [category, setCategory] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const { data, isLoading, isFetching, error, refetch } = useQuery<Data>('mkt-apps', () => axios.get('/api/platform-growth/marketplace/apps').then(r => r.data))

  // Back from a paid checkout: the app is active once the payment is confirmed.
  const [paidId, setPaidId] = useState<string | null>(null)
  const payment = usePaymentReturn(!!paidId, async () => {
    const r = await refetch()
    return !!r.data?.installs.some(i => i.id === paidId && i.status === 'active')
  })
  useEffect(() => {
    if (payment.state === 'done') { toast.success(t('paid_installed')); payment.dismiss() }
  }, [payment.state]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!router.isReady || !router.query.installed) return
    setTab('installed')
    setPaidId(String(router.query.installed))
    router.replace('/dashboard/marketplace', undefined, { shallow: true })
  }, [router.isReady, router.query.installed]) // eslint-disable-line react-hooks/exhaustive-deps

  const apps = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return (data?.apps || []).filter(a => (!category || a.category === category) &&
      (!needle || [a.name, a.partner_name, ...Object.values(a.tagline), ...Object.values(a.description)].some(s => String(s || '').toLowerCase().includes(needle))))
  }, [data, q, category])
  const installedIds = new Set((data?.installs || []).filter(i => i.status === 'active').map(i => i.app.id))
  const open = openId ? (data?.apps || []).find(a => a.id === openId) || (data?.installs || []).find(i => i.app.id === openId)?.app || null : null
  const activeCount = (data?.installs || []).filter(i => i.status === 'active').length

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('description')}
          actions={<Button variant="secondary" icon={PuzzlePieceIcon} href="/dashboard/marketplace/publish">{t('publish_link')}</Button>} />
        {error ? <PgLoadState error={error} feature="allow_marketplace" onRetry={() => refetch()} /> : (
          <>
            <ViewOnlyNote show={!canEdit} />
            {payment.state === 'waiting' && <Notice tone="info" icon={ClockIcon} title={t('confirming_title')}>{t('confirming_body')}</Notice>}
            {payment.state === 'late' && (
              <Notice tone="warning" icon={ClockIcon} title={t('confirm_late_title')}
                action={<Button size="sm" variant="secondary" loading={isFetching} onClick={() => refetch().then(r => { if (r.data?.installs.some(i => i.id === paidId && i.status === 'active')) payment.dismiss() })}>{t('check_again')}</Button>}>
                {t('confirm_late_body')}
              </Notice>
            )}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <Tabs value={tab} onChange={id => setTab(id as 'browse' | 'installed')} variant="segmented"
                tabs={[{ id: 'browse', label: t('tab_browse'), icon: Squares2X2Icon }, { id: 'installed', label: t('tab_installed'), icon: CheckBadgeIcon, count: activeCount || undefined }]} />
              {data && (
                <p className="text-sm text-muted">
                  {data.limit < 0 ? t('usage_unlimited', { used: fmtNumber(data.used) }) : t('usage', { used: fmtNumber(data.used), limit: fmtNumber(data.limit) })}
                </p>
              )}
            </div>

            {tab === 'browse' ? (
              <>
                <div className="flex flex-col gap-3 sm:flex-row">
                  <SearchInput value={q} onChange={setQ} placeholder={t('search_ph')} wrapperClassName="sm:max-w-sm sm:flex-1" aria-label={t('search_ph')} />
                  <Select value={category} onChange={e => setCategory(e.target.value)} className="sm:w-56" aria-label={t('category')}
                    options={[{ value: '', label: t('all_categories') }, ...MKT_CATEGORIES.map(c => ({ value: c, label: t(`cat_${c}`) }))]} />
                </div>
                {isLoading ? (
                  <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(280px,1fr))]">
                    {[0, 1, 2, 3, 4, 5].map(i => <Skeleton key={i} className="h-48 w-full rounded-card" />)}
                  </div>
                ) : apps.length === 0 ? (
                  <EmptyState variant="card" icon={Squares2X2Icon}
                    title={(data?.apps || []).length ? t('empty_search_title') : t('empty_title')}
                    description={(data?.apps || []).length ? t('empty_search_desc') : t('empty_desc')} />
                ) : (
                  <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(280px,1fr))]">
                    {apps.map(a => <AppCard key={a.id} app={a} installed={installedIds.has(a.id)} onOpen={() => setOpenId(a.id)} />)}
                  </div>
                )}
              </>
            ) : (
              <InstalledList installs={data?.installs} loading={isLoading} canEdit={canEdit} onOpen={setOpenId} />
            )}
          </>
        )}
      </div>
      {open && data && (
        <AppDetail app={open} onClose={() => setOpenId(null)} canEdit={canEdit}
          installed={installedIds.has(open.id)} everInstalled={data.installed_app_ids.includes(open.id)}
          myReview={data.reviews.find(r => r.app_id === open.id) || null} onInstalled={() => { setOpenId(null); setTab('installed') }} />
      )}
    </DashboardLayout>
  )
}

function AppCard({ app, installed, onOpen }: { app: PublicApp; installed: boolean; onOpen: () => void }) {
  const { t, lang, fmtNumber } = useT(messages)
  const price = usePrice()
  return (
    <Card as="article" padding="none" interactive className="group flex flex-col">
      <button type="button" onClick={onOpen} className="flex flex-1 flex-col gap-3 rounded-card p-5 text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-teal">
        <div className="flex items-start gap-3">
          <AppIcon app={app} />
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-[15px] font-semibold text-ink" dir="auto">{app.name}</h3>
            {app.partner_name && <p className="truncate text-xs text-muted">{t('by_partner', { name: app.partner_name })}</p>}
          </div>
          {installed && <Badge tone="success" size="sm" icon={CheckCircleIcon}>{t('installed_badge')}</Badge>}
        </div>
        <p className="line-clamp-2 min-h-[2.5rem] text-sm leading-relaxed text-body">{localized(app.tagline, lang)}</p>
        <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-line-soft pt-3 text-xs text-muted">
          {app.rating_count > 0 ? (
            <span className="inline-flex items-center gap-1"><Stars value={app.rating_avg} /><span className="tabular">{t('rating_of', { avg: app.rating_avg.toFixed(1), n: fmtNumber(app.rating_count) })}</span></span>
          ) : <span>{t('no_ratings')}</span>}
          <span aria-hidden="true">·</span>
          <span>{t(`cat_${app.category}`)}</span>
          <span className={cn('ms-auto rounded-full px-2 py-0.5 text-xs font-semibold', app.pricing_model === 'free' ? 'bg-success-bg text-success' : 'bg-chip text-chip-ink')}>{price(app)}</span>
        </div>
      </button>
    </Card>
  )
}

function InstalledList({ installs, loading, canEdit, onOpen }: { installs: Install[] | undefined; loading: boolean; canEdit: boolean; onOpen: (id: string) => void }) {
  const { t, fmtDate } = useT(messages)
  const codes = useMktCodes()
  const qc = useQueryClient()
  const [removing, setRemoving] = useState<Install | null>(null)
  const m = useMutation((i: Install) => axios.delete(`/api/platform-growth/marketplace/installs/${i.id}`), {
    onSuccess: (_r, i) => { toast.success(t(i.status === 'pending_payment' ? 'purchase_cancelled' : 'uninstalled_ok', { name: i.app.name })); setRemoving(null); qc.invalidateQueries('mkt-apps') },
    onError: (e: unknown) => { toast.error(pgError(e, codes)); setRemoving(null); qc.invalidateQueries('mkt-apps') },
  })
  const reconnect = useMutation((i: Install) => axios.post(`/api/platform-growth/marketplace/installs/${i.id}`), {
    onSuccess: () => { toast.success(t('reconnect_ok')) },
    onError: (e: unknown) => void toast.error(pgError(e, codes)),
    onSettled: () => { qc.invalidateQueries('mkt-apps') },
  })
  if (loading) return <div className="flex flex-col gap-3">{[0, 1].map(i => <Skeleton key={i} className="h-28 w-full rounded-card" />)}</div>
  if (!installs?.length) return <EmptyState variant="card" icon={CheckBadgeIcon} title={t('installed_empty_title')} description={t('installed_empty_desc')} />
  return (
    <div className="flex flex-col gap-3">
      {installs.map(i => (
        <Card key={i.id} padding="none">
          <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center">
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <AppIcon app={i.app} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={() => onOpen(i.app.id)} className="truncate text-[15px] font-semibold text-ink hover:underline">{i.app.name}</button>
                  {i.status === 'pending_payment'
                    ? <Badge tone="warning" size="sm" icon={ClockIcon}>{t('pending_payment')}</Badge>
                    : i.suspended ? <Badge tone="danger" size="sm" dot>{t('suspended')}</Badge>
                    : i.granted_scopes.length > 0 && (i.connected
                      ? <Badge tone="success" size="sm" dot>{t('connected')}</Badge>
                      : <Badge tone="neutral" size="sm" icon={ClockIcon}>{t('waiting_partner')}</Badge>)}
                </div>
                <p className="mt-0.5 text-xs text-muted">{[i.status === 'active' && t('installed_on', { date: fmtDate(i.installed_at) }), i.app.partner_name && t('by_partner', { name: i.app.partner_name })].filter(Boolean).join(' · ')}</p>
                {i.suspended && <p className="mt-1 text-xs text-muted">{t('suspended_hint')}</p>}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {i.granted_scopes.length
                    ? i.granted_scopes.map(s => <Badge key={s} tone="neutral" size="sm" icon={LockClosedIcon}>{scopeLabel(t, s)}</Badge>)
                    : <span className="text-xs text-muted">{t('no_permissions')}</span>}
                </div>
              </div>
            </div>
            {canEdit && (
              <div className="flex shrink-0 flex-wrap gap-2 self-start sm:self-center">
                {i.status === 'active' && !i.connected && !i.suspended && i.granted_scopes.length > 0 && (
                  <Button variant="secondary" size="sm" icon={ArrowPathIcon} loading={reconnect.isLoading && reconnect.variables?.id === i.id} onClick={() => reconnect.mutate(i)}>{t('reconnect')}</Button>
                )}
                <Button variant="secondary" size="sm" icon={TrashIcon} onClick={() => setRemoving(i)}>{t(i.status === 'pending_payment' ? 'cancel_purchase' : 'uninstall')}</Button>
              </div>
            )}
          </div>
        </Card>
      ))}
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} destructive loading={m.isLoading}
        title={removing ? t(removing.status === 'pending_payment' ? 'cancel_purchase_title' : 'uninstall_title', { name: removing.app.name }) : ''}
        description={t(removing?.status === 'pending_payment' ? 'cancel_purchase_desc' : 'uninstall_desc')} confirmLabel={t(removing?.status === 'pending_payment' ? 'cancel_purchase' : 'uninstall')}
        onConfirm={() => { if (removing) m.mutate(removing) }} />
    </div>
  )
}

interface ReviewRow { rating: number; comment: string | null; updated_at: string; reviewer: string | null }

function AppDetail({ app, onClose, canEdit, installed, everInstalled, myReview, onInstalled }: {
  app: PublicApp; onClose: () => void; canEdit: boolean; installed: boolean; everInstalled: boolean; myReview: Review | null; onInstalled: () => void
}) {
  const { t, lang, fmtNumber, fmtRelative } = useT(messages)
  const codes = useMktCodes()
  const price = usePrice()
  const qc = useQueryClient()
  const [step, setStep] = useState<'detail' | 'consent'>('detail')
  const [agree, setAgree] = useState(false)
  const reviewsQ = useQuery<{ reviews: ReviewRow[] }>(['mkt-reviews', app.id], () => axios.get(`/api/platform-growth/marketplace/apps/${app.id}/reviews`).then(r => r.data))
  const install = useMutation(() => axios.post('/api/platform-growth/marketplace/installs', { app_id: app.id, scopes: app.scopes }).then(r => r.data as { status: string; checkout_url?: string }), {
    onSuccess: r => {
      if (r.checkout_url) { toast(t('redirect_payment')); window.location.assign(r.checkout_url); return }
      toast.success(t('installed_ok', { name: app.name }))
      qc.invalidateQueries('mkt-apps')
      onInstalled()
    },
    onError: (e: unknown) => void toast.error(pgError(e, codes)),
  })
  const description = localized(app.description, lang)

  const footer = step === 'consent' ? (
    <>
      <Button variant="secondary" onClick={() => setStep('detail')}>{t('details')}</Button>
      <Button icon={ShieldCheckIcon} loading={install.isLoading} disabled={!agree && app.scopes.length > 0} onClick={() => install.mutate()}>
        {app.pricing_model === 'free' ? t('install') : t('install_buy')}
      </Button>
    </>
  ) : canEdit && !installed ? (
    <Button onClick={() => { setAgree(false); setStep('consent') }}>{app.pricing_model === 'free' ? t('install') : t('install_buy')}</Button>
  ) : undefined

  return (
    <Modal open onClose={onClose} size="lg" sheetOnMobile footer={footer}
      title={<span className="flex items-center gap-3"><AppIcon app={app} size="sm" /><span className="min-w-0 truncate" dir="auto">{app.name}</span></span>}
      description={app.partner_name ? t('by_partner', { name: app.partner_name }) : undefined}>
      {step === 'consent' ? (
        <div className="flex flex-col gap-4">
          <h3 className="text-sm font-semibold text-ink">{t('consent_title', { name: app.name })}</h3>
          {app.scopes.length ? (
            <ul className="flex flex-col gap-2">
              {app.scopes.map(s => (
                <li key={s} className="flex items-start gap-2.5 rounded-xl border border-line-soft bg-surface-2 px-3.5 py-2.5 text-sm text-body">
                  <LockClosedIcon className="mt-0.5 h-4 w-4 shrink-0 text-brand-ink" aria-hidden="true" />
                  <span className="flex-1">{scopeLabel(t, s)}</span>
                  <code dir="ltr" className="hidden rounded bg-surface-3 px-1.5 py-0.5 font-mono text-2xs text-muted sm:inline">{s}</code>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm text-muted">{t('no_permissions')}</p>}
          {app.template_count > 0 && <p className="rounded-xl bg-chip/50 px-3.5 py-2.5 text-sm text-chip-ink">{t('template_note', { n: fmtNumber(app.template_count) })}</p>}
          {app.scopes.length > 0 && (
            <>
              <p className="text-xs leading-relaxed text-muted">{t('consent_note')}</p>
              <Checkbox checked={agree} onChange={e => setAgree(e.target.checked)} label={t('consent_check')} />
            </>
          )}
          <p className="text-sm font-semibold text-ink">{price(app)}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={app.pricing_model === 'free' ? 'success' : 'brand'}>{price(app)}</Badge>
            <Badge tone="neutral">{t(`kind_${app.kind}`)}</Badge>
            <Badge tone="neutral">{t(`cat_${app.category}`)}</Badge>
            {installed && <Badge tone="success" icon={CheckCircleIcon}>{t('installed_badge')}</Badge>}
            {app.rating_count > 0 && <span className="inline-flex items-center gap-1 text-xs text-muted"><Stars value={app.rating_avg} />{t('rating_of', { avg: app.rating_avg.toFixed(1), n: fmtNumber(app.rating_count) })}</span>}
          </div>
          <section>
            <h3 className="eyebrow mb-2">{t('about')}</h3>
            <p className="whitespace-pre-line text-sm leading-relaxed text-body" dir="auto">{description}</p>
          </section>
          <section>
            <h3 className="eyebrow mb-2">{t('permissions')}</h3>
            {app.scopes.length ? (
              <div className="flex flex-wrap gap-1.5">{app.scopes.map(s => <Badge key={s} tone="neutral" icon={LockClosedIcon}>{scopeLabel(t, s)}</Badge>)}</div>
            ) : <p className="text-sm text-muted">{t('no_permissions')}</p>}
            {app.template_count > 0 && <p className="mt-2 text-sm text-muted">{t('template_note', { n: fmtNumber(app.template_count) })}</p>}
          </section>
          <section>
            <h3 className="eyebrow mb-2">{t('details')}</h3>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
              <div><dt className="text-xs text-muted">{t('version')}</dt><dd className="text-ink" dir="ltr">{app.version}</dd></div>
              <div><dt className="text-xs text-muted">{t('type')}</dt><dd className="text-ink">{t(`kind_${app.kind}`)}</dd></div>
              <div><dt className="text-xs text-muted">{t('installs_label')}</dt><dd className="tabular text-ink">{fmtNumber(app.installs_count)}</dd></div>
            </dl>
            <div className="mt-3 flex flex-wrap gap-2">
              {app.support_email && <Button size="sm" variant="ghost" icon={LifebuoyIcon} href={`mailto:${app.support_email}`} external>{t('support')}</Button>}
              {app.privacy_url && <Button size="sm" variant="ghost" icon={ArrowTopRightOnSquareIcon} href={app.privacy_url} external>{t('privacy')}</Button>}
              {app.website_url && <Button size="sm" variant="ghost" icon={ArrowTopRightOnSquareIcon} href={app.website_url} external>{t('website')}</Button>}
            </div>
          </section>
          <section>
            <h3 className="eyebrow mb-2">{t('reviews')}</h3>
            {everInstalled && canEdit ? <RateForm appId={app.id} initial={myReview} /> : <p className="mb-3 text-xs text-muted">{t('rate_hint')}</p>}
            {reviewsQ.isLoading ? <Skeleton lines={3} /> : !reviewsQ.data?.reviews.length ? <p className="text-sm text-muted">{t('reviews_empty')}</p> : (
              <ul className="divide-y divide-line-soft">
                {reviewsQ.data.reviews.map((r, i) => (
                  <li key={i} className="py-3">
                    <div className="flex items-center gap-2 text-xs text-muted"><Stars value={r.rating} />{r.reviewer && <span className="font-medium text-ink">{r.reviewer}</span>}<span>· {fmtRelative(r.updated_at)}</span></div>
                    {r.comment && <p className="mt-1 whitespace-pre-line text-sm text-body" dir="auto">{r.comment}</p>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </Modal>
  )
}

function RateForm({ appId, initial }: { appId: string; initial: Review | null }) {
  const { t } = useT(messages)
  const codes = useMktCodes()
  const qc = useQueryClient()
  const [rating, setRating] = useState(initial?.rating || 0)
  const [comment, setComment] = useState(initial?.comment || '')
  const m = useMutation(() => axios.post(`/api/platform-growth/marketplace/apps/${appId}/reviews`, { rating, comment: comment.trim() || null }), {
    onSuccess: () => { toast.success(t('rating_saved')); qc.invalidateQueries('mkt-apps'); qc.invalidateQueries(['mkt-reviews', appId]) },
    onError: (e: unknown) => void toast.error(pgError(e, codes)),
  })
  return (
    <form className="mb-4 flex flex-col gap-3 rounded-card border border-line-soft bg-surface-2 p-4" onSubmit={e => { e.preventDefault(); m.mutate() }}>
      <span className="text-sm font-medium text-ink">{t('your_rating')}</span>
      <StarInput value={rating} onChange={setRating} />
      <Textarea rows={2} maxLength={1000} value={comment} placeholder={t('comment_ph')} onChange={e => setComment(e.target.value)} aria-label={t('comment_ph')} />
      <div><Button type="submit" size="sm" loading={m.isLoading} disabled={rating < 1}>{t('submit_rating')}</Button></div>
    </form>
  )
}
