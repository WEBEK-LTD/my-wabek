import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowTopRightOnSquareIcon, ChatBubbleBottomCenterTextIcon, Cog6ToothIcon, EnvelopeOpenIcon, ExclamationTriangleIcon, PaperAirplaneIcon, PauseIcon, StarIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, DataTable, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, StatCard, Switch, Textarea, cn } from '@/components/ui'
import { GrowthLoadState, LangTextEditor, SectionHeader, Stars, SendingFrom, ViewOnlyNote, growthError, useGrowthSettings, useSaveGrowthSettings, useSettingsForm } from '@/components/growth/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/growth/reviews'
import common from '@/locales/dashboard/growth/common'
import commonA from '@/locales/dashboard/common-a'
import { canUseWhatsApp, phoneText } from '@/lib/channels/phone-display'
import { toLatinDigits } from '@/lib/bot-text'
import { sendErrorText } from '@/lib/send-error-text'
import { Pagination } from '@/components/commerce/shared'
import { LoadError } from '@/components/analytics/LoadError'
import type { GrowthSettings } from '@/lib/growth/settings'

type RStatus = 'scheduled' | 'sent' | 'opened' | 'rated' | 'clicked' | 'feedback' | 'failed' | 'skipped'
interface Req { id: string; phone: string; name: string | null; trigger: 'manual' | 'purchase' | 'conversation_closed' | 'api'; status: RStatus; rating: number | null; feedback: string | null; send_at: string; sent_at: string | null; feedback_at: string | null; created_at: string; error: string | null }
interface Data { stats: { sent: number; opened: number; rated: number; clicked: number; feedback: number; scheduled: number; average: number | null }; requests: Req[]; total: number }

const PAGE = 50, FB_PAGE = 20
const TONE: Record<RStatus, 'neutral' | 'info' | 'violet' | 'brand' | 'success' | 'warning' | 'danger'> = {
  scheduled: 'neutral', sent: 'info', opened: 'violet', rated: 'brand', clicked: 'success', feedback: 'warning', failed: 'danger', skipped: 'neutral',
}

export default function ReviewsPage() {
  const { t, lang, fmtNumber, fmtRelative } = useT(messages)
  const { t: tc } = useT(common)
  const canEdit = usePermissions().can('growth', 'edit')
  const settingsQ = useGrowthSettings()
  const save = useSaveGrowthSettings()
  const [page, setPage] = useState(1)
  const [fbPage, setFbPage] = useState(1)
  const { data, isLoading, error, refetch } = useQuery<Data>(['growth-reviews', 'list', page], () => axios.get('/api/growth/reviews', { params: { page, limit: PAGE } }).then(r => r.data), { keepPreviousData: true })
  const fb = useQuery<Data>(['growth-reviews', 'feedback', fbPage], () => axios.get('/api/growth/reviews', { params: { feedback: 1, page: fbPage, limit: FB_PAGE } }).then(r => r.data), { keepPreviousData: true })
  const [askOpen, setAskOpen] = useState(false)
  const rv = settingsQ.data?.settings.reviews
  const s = data?.stats
  const pct = (n: number) => (s?.sent ? Math.round((n / s.sent) * 100) : 0)
  const feedback = fb.data?.requests || []
  // Why a request did not go out (yet).
  const why = (r: Req) => (r.status === 'skipped' ? t('skipped_why') : !r.error ? null : r.status === 'failed' ? sendErrorText(r.error, lang) : r.status === 'scheduled' ? t('retry_why', { reason: sendErrorText(r.error, lang) }) : null)

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
          actions={canEdit && !error ? <Button icon={StarIcon} onClick={() => setAskOpen(true)} disabled={!rv?.google_review_url}>{t('ask')}</Button> : undefined} />
        {error ? <GrowthLoadState error={error} feature="allow_review_requests" onRetry={() => refetch()} /> : (
          <>
            <ViewOnlyNote show={!canEdit} />
            {rv && !rv.google_review_url ? (
              <div className="flex items-center gap-2 rounded-card border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning"><ExclamationTriangleIcon className="h-5 w-5 shrink-0" aria-hidden="true" />{t('no_link')}</div>
            ) : rv && !rv.enabled ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning">
                <span className="flex items-center gap-2"><PauseIcon className="h-5 w-5 shrink-0" aria-hidden="true" />{t('off')}</span>
                {canEdit && <Button size="sm" variant="secondary" loading={save.isLoading} onClick={() => save.mutate({ reviews: { enabled: true } })}>{t('turn_on')}</Button>}
              </div>
            ) : null}
            <div className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]">
              <StatCard loading={isLoading} icon={PaperAirplaneIcon} label={t('stat_sent')} value={fmtNumber(s?.sent || 0)} />
              <StatCard loading={isLoading} icon={EnvelopeOpenIcon} label={t('stat_opened')} value={fmtNumber(s?.opened || 0)} sub={t('of_sent', { p: pct(s?.opened || 0) })} progress={pct(s?.opened || 0)} progressMax={100} />
              <StatCard loading={isLoading} icon={ArrowTopRightOnSquareIcon} label={t('stat_clicked')} value={fmtNumber(s?.clicked || 0)} sub={t('of_sent', { p: pct(s?.clicked || 0) })} subTone="success" progress={pct(s?.clicked || 0)} progressMax={100} />
              <StatCard loading={isLoading} icon={StarIcon} label={t('stat_avg')} value={s?.average != null ? <bdi dir="ltr">{s.average.toFixed(1)} / 5</bdi> : '—'} sub={t('stat_feedback', { n: fmtNumber(s?.feedback || 0) })} />
            </div>

            <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_400px]">
              <div className="flex min-w-0 flex-col gap-6">
                <Card padding="none">
                  <SectionHeader title={t('requests')} icon={StarIcon} tone="warning" />
                  <DataTable<Req> rows={data?.requests} loading={isLoading} rowKey={r => r.id} minWidth={680} caption={t('requests')}
                    empty={<EmptyState icon={StarIcon} title={t('empty_title')} description={t('empty_desc')} action={canEdit && rv?.google_review_url ? <Button icon={StarIcon} onClick={() => setAskOpen(true)}>{t('ask')}</Button> : undefined} />}
                    columns={[
                      { key: 'c', header: t('col_customer'), cell: r => <div className="min-w-0"><p className="truncate font-medium text-ink" dir="auto">{r.name || '—'}</p><p className="text-xs text-muted"><bdi dir="ltr">{phoneText(r.phone)}</bdi></p></div> },
                      { key: 't', header: t('col_trigger'), hideBelow: 'md', cell: r => <span className="text-[13px] text-muted">{t(`tr_${r.trigger}`)}</span> },
                      { key: 's', header: t('col_status'), cell: r => <><Badge tone={TONE[r.status]} dot>{t(`rs_${r.status}`)}</Badge>{why(r) && <p className={cn('mt-1 max-w-[260px] text-xs', r.status === 'skipped' ? 'text-muted' : 'text-warning')}>{why(r)}</p>}</> },
                      { key: 'r', header: t('col_rating'), cell: r => (r.rating ? <Stars value={r.rating} /> : <span className="text-muted">—</span>) },
                      { key: 'w', header: t('col_when'), hideBelow: 'lg', cell: r => <span className="text-[13px] text-muted">{fmtRelative(r.status === 'scheduled' ? r.send_at : r.sent_at || r.send_at)}</span> },
                    ]} />
                  <Pagination page={page} total={data?.total || 0} limit={PAGE} onChange={setPage} />
                </Card>
                <Card padding="none">
                  <SectionHeader title={t('feedback_title')} subtitle={t('feedback_sub')} icon={ChatBubbleBottomCenterTextIcon} tone="violet" />
                  {fb.isLoading ? <div className="p-5"><Skeleton lines={3} /></div> : fb.error && !fb.data ? <div className="p-5"><LoadError size="sm" onRetry={() => fb.refetch()} /></div> : feedback.length === 0 ? <p className="px-5 py-6 text-sm text-muted sm:px-6">{t('feedback_empty')}</p> : (
                    <ul className="divide-y divide-line-soft">
                      {feedback.map(r => (
                        <li key={r.id} className="flex flex-col gap-1.5 px-5 py-4 sm:px-6">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-ink">{r.name || <span dir="ltr">{phoneText(r.phone) || '—'}</span>}</span>
                            <span className="flex items-center gap-2">{r.rating && <Stars value={r.rating} />}<span className="text-xs text-muted">{fmtRelative(r.feedback_at || r.created_at)}</span></span>
                          </div>
                          <p className="whitespace-pre-line text-sm leading-relaxed text-body">{r.feedback}</p>
                          {canUseWhatsApp(r.phone) && <a href={`https://wa.me/${r.phone}`} target="_blank" rel="noopener noreferrer" className="text-xs font-medium text-link hover:text-link-hover" dir="ltr">{phoneText(r.phone)}</a>}
                        </li>
                      ))}
                    </ul>
                  )}
                  <Pagination page={fbPage} total={fb.data?.total || 0} limit={FB_PAGE} onChange={setFbPage} />
                </Card>
              </div>
              {settingsQ.data && <ReviewSettings settings={settingsQ.data.settings} defaults={settingsQ.data.defaults.review_request} company={settingsQ.data.company} canEdit={canEdit} />}
            </div>
          </>
        )}
      </div>
      <AskModal open={askOpen} onClose={() => setAskOpen(false)} />
    </DashboardLayout>
  )
}

function ReviewSettings({ settings, defaults, company, canEdit }: { settings: GrowthSettings; defaults: Partial<Record<string, string>>; company: string; canEdit: boolean }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const { form, set, dirty, save, saving, error } = useSettingsForm(settings, ['reviews'])
  const f = form.reviews, setF = (v: GrowthSettings['reviews']) => set('reviews', v)
  return (
    <Card padding="none" className="xl:sticky xl:top-20">
      <SectionHeader title={t('settings')} icon={Cog6ToothIcon} action={canEdit ? <Button size="sm" loading={saving} disabled={!dirty} onClick={() => save()}>{tc('save')}</Button> : undefined} />
      <fieldset disabled={!canEdit} className="flex flex-col gap-4 p-5">
        <Switch checked={f.enabled} onChange={v => setF({ ...f, enabled: v })} label={t('s_enabled')} />
        <Field label={t('s_link')} hint={t('s_link_hint')} error={error('reviews.google_review_url')}><Input inputMode="url" dir="ltr" value={f.google_review_url} placeholder="https://g.page/r/…/review" onChange={e => setF({ ...f, google_review_url: e.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('s_threshold')} hint={t('s_threshold_hint')}>
            <Select value={f.threshold} onChange={e => setF({ ...f, threshold: Number(e.target.value) })} options={[5, 4, 3].map(n => ({ value: n, label: t('stars', { n }) }))} />
          </Field>
          <Field label={t('s_delay')}><Input type="number" dir="ltr" min={0} max={720} value={f.delay_hours} onChange={e => setF({ ...f, delay_hours: Number(e.target.value) || 0 })} /></Field>
        </div>
        <Switch checked={f.on_purchase} onChange={v => setF({ ...f, on_purchase: v })} label={t('s_on_purchase')} />
        <Switch checked={f.on_conversation_closed} onChange={v => setF({ ...f, on_conversation_closed: v })} label={t('s_on_closed')} />
        <Field label={t('s_cooldown')}><Input type="number" dir="ltr" min={0} max={3650} value={f.cooldown_days} onChange={e => setF({ ...f, cooldown_days: Number(e.target.value) || 0 })} /></Field>
        <LangTextEditor label={t('s_message')} value={f.message} onChange={v => setF({ ...f, message: v })} defaults={defaults} placeholders={['name', 'company', 'link']} disabled={!canEdit} rows={4} />
        <div>
          <p className="mb-2 text-xs font-medium text-muted">{t('preview')}</p>
          <div className="rounded-card border border-line bg-surface-2 p-4 text-center">
            <p className="text-sm font-semibold text-ink">{t('preview_q', { company })}</p>
            <div className="mt-2 flex justify-center"><Stars value={5} size="md" /></div>
          </div>
        </div>
      </fieldset>
    </Card>
  )
}

const MAX_ASK = 1000 // as in lib/growth/reviews.ts

function AskModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const { t: tca } = useT(commonA)
  const qc = useQueryClient()
  const settingsQ = useGrowthSettings()
  const [phones, setPhones] = useState('')
  useEffect(() => { if (open) setPhones('') }, [open])
  const list = Array.from(new Set(phones.split(/[\n,;]+/).map(p => toLatinDigits(p).replace(/\D/g, '')).filter(Boolean)))
  const tooMany = list.length > MAX_ASK
  const m = useMutation(() => axios.post('/api/growth/reviews', { phones: list }).then(r => r.data as { sent: number; failed: number; waiting: number; recent: number; invalid: number }), {
    onSuccess: r => {
      if (r.sent || r.waiting) toast.success(r.waiting ? t('ask_waiting', { sent: r.sent, n: r.waiting }) : t('ask_done', { sent: r.sent, total: list.length }))
      if (r.recent) toast(t('ask_recent', { n: r.recent }))
      if (r.invalid) toast.error(t('ask_invalid', { n: r.invalid }))
      if (r.failed) toast.error(t('ask_failed', { n: r.failed }))
      qc.invalidateQueries('growth-reviews'); onClose()
    },
    onError: (e: unknown) => void toast.error(growthError(e)),
  })
  return (
    <Modal open={open} onClose={onClose} icon={StarIcon} title={t('ask')} description={t('ask_desc')}
      footer={<><Button variant="secondary" onClick={onClose}>{tca('cancel')}</Button><Button icon={PaperAirplaneIcon} loading={m.isLoading} disabled={!list.length || tooMany} onClick={() => m.mutate()}>{t('ask_send')}{list.length ? ` (${list.length})` : ''}</Button></>}>
      <div className="flex flex-col gap-3">
        <Field label={t('f_phones')} hint={t('f_phones_hint')} error={tooMany ? t('ask_too_many', { max: MAX_ASK, n: list.length }) : undefined}><Textarea rows={5} dir="ltr" value={phones} placeholder={`${tc('phone_ph').replace(/^\D+/, '')}\n971501112233`} onChange={e => setPhones(e.target.value)} /></Field>
        <SendingFrom data={settingsQ.data} />
      </div>
    </Modal>
  )
}
