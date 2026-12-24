import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import { useInfiniteQuery, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowUturnLeftIcon, CheckCircleIcon, ClockIcon, CursorArrowRaysIcon, DocumentDuplicateIcon, EnvelopeIcon, EnvelopeOpenIcon,
  ExclamationTriangleIcon, EyeIcon, PaperAirplaneIcon, PencilSquareIcon, StopCircleIcon, UserGroupIcon, UsersIcon, XCircleIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import {
  Badge, Button, Card, ConfirmDialog, DataTable, EmptyState, Field, Input, Modal, PageHeader, ProgressBar, Select, Skeleton, StatCard, Tabs, cn,
} from '@/components/ui'
import { SectionHeader } from '@/components/growth/shared'
import { useT } from '@/lib/i18n-local'
import { useLeaveGuard } from '@/hooks/useLeaveGuard'
import messages from '@/locales/dashboard/channels/email-editor'
import listMessages from '@/locales/dashboard/channels/email-marketing'
import { blockProblems, cleanBlocks, draftBlocks, hasContent, type Block } from '@/lib/email-marketing/blocks'
import { audienceComplete, RESUMABLE, sendingMinutes, type AudienceSpec } from '@/lib/email-marketing/core'
import { BlockEditor } from '@/components/email-marketing/BlockEditor'
import { AudiencePicker } from '@/components/email-marketing/AudiencePicker'
import { EmailPreview } from '@/components/email-marketing/EmailPreview'
import {
  EmailLoadState, errBody, errStatus, errText, LANGS, pct, RECIPIENT_TONE, STATUS_TONE, toLocalInput,
  type Campaign, type CampaignsResponse, type Lang, type Stats,
  emailErrorText, rebase,
} from '@/components/email-marketing/shared'

type Key = keyof typeof messages.en
type LKey = keyof typeof listMessages.en
interface Draft { name: string; subject: string; preheader: string; from_name: string; language: Lang; blocks: Block[]; audience: AudienceSpec }
interface SettingsLite { settings: null | { company_name: string | null; physical_address: string | null; brand_color: string; provider_config: null | { provider: string; from_name: string | null } }; ready: boolean }

const toDraft = (c: Campaign): Draft => ({
  name: c.name, subject: c.subject, preheader: c.preheader || '', from_name: c.from_name || '', language: c.language,
  blocks: draftBlocks(c.blocks), audience: c.audience || { type: 'all' },
})

export default function EmailCampaignPage() {
  const { t } = useT(messages)
  const { t: tl } = useT(listMessages)
  const router = useRouter()
  const id = typeof router.query.id === 'string' ? router.query.id : ''
  const canEdit = usePermissions().can('email_marketing', 'edit')
  const q = useQuery<{ campaign: Campaign; stats: Stats }>(['email-mkt-campaign', id], () => axios.get(`/api/email-marketing/campaigns/${id}`).then(r => r.data), {
    enabled: !!id,
    refetchInterval: d => (d && ['sending', 'scheduled', 'paused_limit'].includes(d.campaign.status) ? 15000 : false),
  })
  const settings = useQuery<SettingsLite>('email-mkt-settings', () => axios.get('/api/email-marketing/settings').then(r => r.data), { enabled: !!id })

  const c = q.data?.campaign
  const report = !!c && !['draft', 'scheduled'].includes(c.status)

  return (
    <DashboardLayout title={c?.name || t('page_title')}>
      <div className="flex flex-col gap-6">
        {q.error ? (
          errStatus(q.error) === 404 ? (
            <>
              <PageHeader title={t('page_title')} back={{ href: '/dashboard/email-marketing', label: t('back') }} />
              <Card><EmptyState icon={EnvelopeIcon} title={t('not_found')} action={<Button href="/dashboard/email-marketing" variant="secondary">{t('back')}</Button>} /></Card>
            </>
          ) : <EmailLoadState error={q.error} onRetry={() => q.refetch()} notMigrated={tl('err_not_migrated')} />
        ) : !c ? (
          <>
            <PageHeader title={<Skeleton className="h-8 w-64" />} back={{ href: '/dashboard/email-marketing', label: t('back') }} />
            <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_480px]" aria-label={t('loading')}>
              <Card><Skeleton lines={8} /></Card><Card><Skeleton className="h-[520px] w-full" /></Card>
            </div>
          </>
        ) : report ? (
          <Report campaign={c} stats={q.data!.stats} settings={settings.data} canEdit={canEdit} onChanged={() => q.refetch()} />
        ) : (
          <Editor key={c.id} campaign={c} settings={settings.data} canEdit={canEdit} onSaved={() => q.refetch()} />
        )}
      </div>
    </DashboardLayout>
  )
}

/* ── Editor ─────────────────────────────────────────────────────────────── */

function Editor({ campaign: c, settings, canEdit, onSaved }: { campaign: Campaign; settings: SettingsLite | undefined; canEdit: boolean; onSaved: () => void }) {
  const { t, lang, fmtNumber, fmtDateTime } = useT(messages)
  const { t: tl } = useT(listMessages)
  const has = (k: string) => k in messages.en
  const qc = useQueryClient()
  const router = useRouter()
  const [draft, setDraft] = useState<Draft>(() => toDraft(c))
  const [base, setBase] = useState<Draft>(() => toDraft(c))
  const [saving, setSaving] = useState(false)
  const [count, setCount] = useState<number | null>(null)
  const [sendOpen, setSendOpen] = useState(false)
  const [unscheduleOpen, setUnscheduleOpen] = useState(false)
  const [testTo, setTestTo] = useState('')
  const [testing, setTesting] = useState(false)
  // What is on the screen now, for work that waited for an answer meanwhile.
  const latest = useRef({ draft, base })
  latest.current = { draft, base }
  /** The campaign as stored: it replaces what was on screen at `from`, never what was typed since. */
  const stored = (campaign: Campaign, from: Draft) => {
    const to = toDraft(campaign), next = rebase(latest.current.draft, from, to)
    latest.current = { draft: next, base: to }
    setDraft(next); setBase(to)
  }
  useEffect(() => { stored(c, latest.current.base) }, [c.updated_at]) // eslint-disable-line react-hooks/exhaustive-deps
  const list = useQuery<CampaignsResponse>(['email-mkt-campaigns', 'usage'], () => axios.get('/api/email-marketing/campaigns', { params: { limit: 1 } }).then(r => r.data))

  const scheduled = c.status === 'scheduled'
  const editable = canEdit && !scheduled
  const dirty = JSON.stringify(draft) !== JSON.stringify(base)
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft(p => ({ ...p, [k]: v }))
  const s = settings?.settings

  useLeaveGuard(dirty && editable, t('leave_question'))

  const save = async (): Promise<boolean> => {
    setSaving(true)
    const sent = latest.current.draft
    try {
      const r = await axios.put(`/api/email-marketing/campaigns/${c.id}`, { ...sent, preheader: sent.preheader || null, from_name: sent.from_name || null })
      stored(r.data.campaign, sent)
      qc.setQueryData(['email-mkt-campaign', c.id], (old: unknown) => ({ ...(old as object), campaign: r.data.campaign }))
      void qc.invalidateQueries('email-mkt-campaigns')
      return true
    } catch (e) { toast.error(errText<Key>(e, t, has)); return false } finally { setSaving(false) }
  }

  /** Everything on the screen is stored, also what was typed while it was being saved. */
  const saveAll = async (): Promise<boolean> => {
    for (let i = 0; i < 5 && JSON.stringify(latest.current.draft) !== JSON.stringify(latest.current.base); i++) if (!(await save())) return false
    return true
  }

  const sendTest = async () => {
    if (!(await saveAll())) return
    setTesting(true)
    try { await axios.post(`/api/email-marketing/campaigns/${c.id}`, { action: 'test', email: testTo.trim() }); toast.success(t('test_sent', { email: testTo.trim() })) }
    catch (e) { const b = errBody(e); toast.error(b?.code === 'send_failed' ? t('err_send_failed', { error: emailErrorText(b.error || '', lang) }) : errText<Key>(e, t, has)) }
    finally { setTesting(false) }
  }

  const unschedule = async () => {
    try { await axios.post(`/api/email-marketing/campaigns/${c.id}`, { action: 'cancel' }); toast.success(t('unscheduled_toast')); onSaved(); void qc.invalidateQueries('email-mkt-campaigns') }
    catch (e) { toast.error(errText<Key>(e, t, has)) }
    setUnscheduleOpen(false)
  }

  const checks = [
    { ok: !!draft.subject.trim(), label: t('checklist_subject') },
    { ok: hasContent(draft.blocks), label: t('checklist_content') },
    ...(blockProblems(draft.blocks).length ? [{ ok: false, label: t('checklist_links') }] : []),
    { ok: audienceComplete(draft.audience) && count !== 0, label: t('checklist_audience') },
    { ok: !!settings?.ready, label: t('checklist_settings'), action: !settings?.ready },
  ]
  const ready = checks.every(x => x.ok)
  const fromName = draft.from_name || s?.provider_config?.from_name || s?.company_name || ''

  return (
    <>
      <PageHeader eyebrow={tl('eyebrow')} title={<span dir="auto">{draft.name || c.name}</span>} back={{ href: '/dashboard/email-marketing', label: t('back') }}
        actions={canEdit ? (
          <div className="flex flex-wrap items-center gap-2">
            <span className="hidden text-xs text-muted sm:inline" aria-live="polite">{dirty ? t('unsaved') : t('all_saved')}</span>
            {scheduled ? (
              <Button variant="secondary" icon={ArrowUturnLeftIcon} onClick={() => setUnscheduleOpen(true)}>{t('cancel_schedule')}</Button>
            ) : (
              <>
                <Button variant="secondary" loading={saving} disabled={!dirty} onClick={() => void save()}>{t('save')}</Button>
                <Button icon={PaperAirplaneIcon} disabled={!ready} onClick={async () => { if (await saveAll()) setSendOpen(true) }}>{t('send_btn')}</Button>
              </>
            )}
          </div>
        ) : undefined} />

      {!canEdit && <div className="rounded-card border border-line bg-surface-2 px-4 py-3 text-sm text-body">{t('view_only')}</div>}
      {scheduled && c.scheduled_at && (
        <div className="flex items-center gap-2.5 rounded-card border border-line bg-chip px-4 py-3 text-sm text-chip-ink">
          <ClockIcon className="h-5 w-5 shrink-0" aria-hidden="true" />{t('scheduled_banner', { when: fmtDateTime(c.scheduled_at) })}
        </div>
      )}

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_480px]">
        <div className="flex min-w-0 flex-col gap-6">
          <Card padding="none">
            <SectionHeader title={t('msg_title')} icon={PencilSquareIcon} />
            <fieldset disabled={!editable} className="flex flex-col gap-4 p-5 sm:p-6">
              <Field label={t('name_label')}><Input dir="auto" value={draft.name} maxLength={120} onChange={e => set('name', e.target.value)} /></Field>
              <Field label={t('subject')} hint={t('merge_hint')} required>
                <Input dir="auto" value={draft.subject} maxLength={200} placeholder={t('subject_ph')} onChange={e => set('subject', e.target.value)} />
              </Field>
              <Field label={t('preheader')} hint={t('preheader_hint')}>
                <Input dir="auto" value={draft.preheader} maxLength={200} onChange={e => set('preheader', e.target.value)} />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label={t('from_name')} hint={t('from_name_hint')}>
                  <Input dir="auto" value={draft.from_name} maxLength={120} placeholder={s?.provider_config?.from_name || s?.company_name || ''} onChange={e => set('from_name', e.target.value)} />
                </Field>
                <Field label={t('language')} hint={t('language_hint')}>
                  <Select value={draft.language} onChange={e => set('language', e.target.value as Lang)} options={LANGS.map(l => ({ value: l, label: tl(`lang_${l}` as LKey) }))} />
                </Field>
              </div>
            </fieldset>
          </Card>

          <Card padding="none">
            <SectionHeader title={t('content_title')} subtitle={t('content_sub')} icon={EnvelopeIcon} tone="violet" />
            <div className="p-5 sm:p-6">
              <BlockEditor blocks={draft.blocks} onChange={b => set('blocks', b)} brandColor={s?.brand_color || '#0B8A92'} disabled={!editable} />
            </div>
          </Card>

          <Card padding="none">
            <SectionHeader title={t('aud_title')} subtitle={t('aud_sub')} icon={UserGroupIcon} tone="success" />
            <div className="p-5 sm:p-6">
              <AudiencePicker value={draft.audience} onChange={a => set('audience', a)} disabled={!editable} onCount={setCount} />
            </div>
          </Card>
        </div>

        <div className="flex min-w-0 flex-col gap-6 xl:sticky xl:top-20">
          <Card padding="none">
            <SectionHeader title={t('preview_title')} icon={EyeIcon} />
            <div className="p-4 sm:p-5">
              <EmailPreview blocks={draft.blocks} subject={draft.subject} preheader={draft.preheader || null} lang={draft.language} fromName={fromName}
                company={s?.company_name || ''} address={s?.physical_address || ''} brandColor={s?.brand_color || '#0B8A92'} />
            </div>
          </Card>
          {canEdit && (
            <Card padding="none">
              <SectionHeader title={t('checklist_title')} icon={CheckCircleIcon} tone="success" />
              <div className="flex flex-col gap-4 p-5">
                <ul className="flex flex-col gap-2">
                  {checks.map(x => (
                    <li key={x.label} className="flex items-center gap-2 text-sm">
                      {x.ok ? <CheckCircleIcon className="h-5 w-5 shrink-0 text-success" aria-hidden="true" /> : <span className="flex h-5 w-5 shrink-0 items-center justify-center"><span className="h-3.5 w-3.5 rounded-full border-2 border-line-strong" /></span>}
                      <span className={x.ok ? 'text-muted line-through decoration-line-strong' : 'text-ink'}>{x.label}</span>
                      {!x.ok && x.action && <Button size="xs" variant="ghost" onClick={() => router.push('/dashboard/email-marketing?tab=settings')} className="ms-auto">{t('open_settings')}</Button>}
                    </li>
                  ))}
                </ul>
                <Field label={t('test_title')}>
                  <div className="flex gap-2">
                    <Input type="email" dir="ltr" value={testTo} onChange={e => setTestTo(e.target.value)} placeholder={t('test_ph')} />
                    <Button variant="secondary" loading={testing} disabled={!testTo.trim() || !settings?.settings?.provider_config} onClick={sendTest}>{t('test_btn')}</Button>
                  </div>
                </Field>
              </div>
            </Card>
          )}
        </div>
      </div>

      <SendModal open={sendOpen} onClose={() => setSendOpen(false)} campaign={c} provider={s?.provider_config?.provider} subject={draft.subject} count={count}
        left={list.data ? (list.data.usage.limit < 0 ? Infinity : Math.max(0, list.data.usage.limit - list.data.usage.sent_this_month)) : Infinity}
        onDone={() => { setSendOpen(false); onSaved(); void qc.invalidateQueries('email-mkt-campaigns') }} fmtNumber={fmtNumber} />
      <ConfirmDialog open={unscheduleOpen} onClose={() => setUnscheduleOpen(false)} onConfirm={unschedule} title={t('cancel_schedule')} description={t('scheduled_banner', { when: c.scheduled_at ? fmtDateTime(c.scheduled_at) : '' })} confirmLabel={t('cancel_schedule')} />
    </>
  )
}

function SendModal({ open, onClose, campaign, provider, subject, count, left, onDone, fmtNumber }: {
  open: boolean; onClose: () => void; campaign: Campaign; provider: string | undefined; subject: string; count: number | null; left: number; onDone: () => void; fmtNumber: (n: number) => string
}) {
  const { t, fmtDateTime } = useT(messages)
  const has = (k: string) => k in messages.en
  const [mode, setMode] = useState<'now' | 'later'>('now')
  const [at, setAt] = useState(toLocalInput(null))
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setMode('now'); setAt(toLocalInput(null)) } }, [open])
  const when = new Date(at)
  const submit = async () => {
    setBusy(true)
    try {
      await axios.post(`/api/email-marketing/campaigns/${campaign.id}`, mode === 'now' ? { action: 'send_now' } : { action: 'schedule', scheduled_at: when.toISOString() })
      toast.success(mode === 'now' ? t('sent_toast') : t('scheduled_toast'))
      onDone()
    } catch (e) { toast.error(errText<Key>(e, t, has)) } finally { setBusy(false) }
  }
  const n = count ?? 0
  const minutes = sendingMinutes(provider, n)
  const time = minutes < 90 ? t('minutes_n', { n: fmtNumber(minutes) }) : t('hours_n', { n: fmtNumber(Math.round(minutes / 60)) })
  return (
    <Modal open={open} onClose={onClose} title={t('confirm_send_title')} icon={PaperAirplaneIcon} sheetOnMobile
      footer={<>
        <Button variant="secondary" onClick={onClose}>{t('cancel')}</Button>
        <Button icon={PaperAirplaneIcon} loading={busy} disabled={mode === 'later' && !(when.getTime() > Date.now())} onClick={submit}>{mode === 'now' ? t('confirm_send') : t('confirm_schedule')}</Button>
      </>}>
      <div className="flex flex-col gap-4">
        <Field label={t('when')}>
          <Tabs variant="segmented" size="sm" value={mode} onChange={v => setMode(v as 'now' | 'later')} aria-label={t('when')}
            tabs={[{ id: 'now', label: t('when_now') }, { id: 'later', label: t('when_later') }]} />
        </Field>
        {mode === 'later' && <Field label={t('when_at')}><Input type="datetime-local" dir="ltr" value={at} min={toLocalInput(new Date().toISOString())} onChange={e => setAt(e.target.value)} /></Field>}
        <p className="text-sm leading-relaxed text-body">
          {mode === 'now' ? t('confirm_send_desc', { subject, n: fmtNumber(n), time }) : t('confirm_schedule_desc', { subject, when: Number.isFinite(when.getTime()) ? fmtDateTime(when) : '—' })}
        </p>
        {left !== Infinity && n > left && (
          <div className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning-bg px-3 py-2.5 text-[13px] text-warning">
            <ExclamationTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{t('over_cap', { left: fmtNumber(left) })}
          </div>
        )}
      </div>
    </Modal>
  )
}

/* ── Report (sending / sent / cancelled / failed) ───────────────────────── */

type Filter = 'all' | 'opened' | 'clicked' | 'bounced' | 'failed'
interface RecipientRow { id: string; email: string; name: string | null; status: string; sent_at: string | null; opened_at: string | null; open_count: number; clicked_at: string | null; click_count: number; error: string | null }

function Report({ campaign: c, stats, settings, canEdit, onChanged }: { campaign: Campaign; stats: Stats; settings: SettingsLite | undefined; canEdit: boolean; onChanged: () => void }) {
  const { t, lang, fmtNumber, fmtDateTime, fmtRelative } = useT(messages)
  const { t: tl } = useT(listMessages)
  const has = (k: string) => k in messages.en
  const router = useRouter()
  const qc = useQueryClient()
  const [filter, setFilter] = useState<Filter>('all')
  const [stopOpen, setStopOpen] = useState(false)
  const [resuming, setResuming] = useState(false)
  const recipients = useInfiniteQuery(['email-mkt-recipients', c.id, filter, stats.sent],
    ({ pageParam = 1 }) => axios.get(`/api/email-marketing/campaigns/${c.id}/recipients`, {
      params: { page: pageParam, ...(filter === 'opened' || filter === 'clicked' ? { filter } : filter !== 'all' ? { status: filter } : {}) },
    }).then(r => r.data as { recipients: RecipientRow[]; total: number; page: number; has_more: boolean }),
    { getNextPageParam: l => (l.has_more ? l.page + 1 : undefined), keepPreviousData: true })
  const rows = (recipients.data?.pages || []).flatMap(p => p.recipients)
  const blocks = useMemo(() => cleanBlocks(c.blocks), [c.blocks])
  const s = settings?.settings
  const total = Math.max(stats.total, c.total)
  const active = c.status === 'sending' || c.status === 'paused_limit'

  const duplicate = async () => {
    try { const r = await axios.post(`/api/email-marketing/campaigns/${c.id}`, { action: 'duplicate' }); toast.success(t('duplicated')); await router.push(`/dashboard/email-marketing/${r.data.campaign.id}`) }
    catch (e) { toast.error(errText<Key>(e, t, has)) }
  }
  const stop = async () => {
    try { await axios.post(`/api/email-marketing/campaigns/${c.id}`, { action: 'cancel' }); toast.success(t('cancelled_toast')); onChanged(); void qc.invalidateQueries('email-mkt-campaigns') }
    catch (e) { toast.error(errText<Key>(e, t, has)); onChanged() }
    setStopOpen(false)
  }
  const resume = async () => {
    setResuming(true)
    try { await axios.post(`/api/email-marketing/campaigns/${c.id}`, { action: 'resume' }); toast.success(t('resumed')); onChanged(); void qc.invalidateQueries('email-mkt-campaigns') }
    catch (e) { toast.error(errText<Key>(e, t, has)); onChanged() } finally { setResuming(false) }
  }
  const why = c.last_error ? (has(`reason_${c.last_error}`) ? t(`reason_${c.last_error}` as Key) : emailErrorText(c.last_error, lang)) : '—'

  return (
    <>
      <PageHeader eyebrow={<Badge tone={STATUS_TONE[c.status]} dot pulse={c.status === 'sending'}>{tl(`st_${c.status}` as LKey)}</Badge>}
        title={<span dir="auto">{c.name}</span>} description={<span dir="auto">{c.subject}</span>}
        back={{ href: '/dashboard/email-marketing', label: t('back') }}
        actions={canEdit ? (
          <div className="flex flex-wrap gap-2">
            {active && <Button variant="danger-soft" icon={StopCircleIcon} onClick={() => setStopOpen(true)}>{t('cancel_sending')}</Button>}
            <Button variant="secondary" icon={DocumentDuplicateIcon} onClick={duplicate}>{t('duplicate')}</Button>
          </div>
        ) : undefined} />

      {c.status === 'paused_limit' && (
        <div className="flex items-start gap-2.5 rounded-card border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning">
          <ExclamationTriangleIcon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />{t('paused_banner')}
        </div>
      )}
      {c.status === 'sending' && c.last_error && (
        <div className="flex items-start gap-2.5 rounded-card border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning">
          <ClockIcon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />{t('waiting_banner', { reason: why })}
        </div>
      )}
      {c.status === 'failed' && (
        <div className="flex flex-wrap items-center gap-3 rounded-card border border-danger/30 bg-danger-bg px-4 py-3 text-sm text-danger">
          <XCircleIcon className="h-5 w-5 shrink-0 self-start" aria-hidden="true" />
          <div className="min-w-0 flex-1 basis-60">
            <p>{t('failed_banner', { reason: why })}</p>
            {RESUMABLE.has(c.last_error || '') && stats.queued > 0 && <p className="mt-0.5 opacity-90">{t('failed_left', { n: fmtNumber(stats.queued) })}</p>}
          </div>
          {canEdit && RESUMABLE.has(c.last_error || '') && (
            <span className="flex flex-wrap gap-2">
              {c.last_error !== 'start_failed' && <Button size="sm" variant="secondary" href="/dashboard/email-marketing?tab=settings">{t('open_settings')}</Button>}
              <Button size="sm" icon={PaperAirplaneIcon} loading={resuming} onClick={resume}>{t('resume')}</Button>
            </span>
          )}
        </div>
      )}
      {active && total > 0 && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="font-medium text-ink">{t('progress', { sent: fmtNumber(stats.sent), total: fmtNumber(total) })}</span>
            <span className="text-muted"><bdi dir="ltr">{pct(stats.sent, total)}%</bdi></span>
          </div>
          <ProgressBar className="mt-3" value={stats.sent} max={total} />
        </Card>
      )}

      <div className="grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(170px,1fr))]">
        <StatCard icon={UsersIcon} label={t('r_recipients')} value={fmtNumber(total)} sub={stats.queued ? `${t('r_queued')}: ${fmtNumber(stats.queued)}` : c.started_at ? fmtDateTime(c.started_at) : undefined} />
        <StatCard icon={PaperAirplaneIcon} label={t('r_sent')} value={fmtNumber(stats.sent)} sub={stats.failed ? `${t('r_failed')}: ${fmtNumber(stats.failed)}` : undefined} subTone={stats.failed ? 'danger' : 'muted'} />
        <StatCard icon={EnvelopeOpenIcon} label={t('r_opened')} value={<bdi dir="ltr">{pct(stats.opened, stats.sent)}%</bdi>} sub={fmtNumber(stats.opened)} progress={pct(stats.opened, stats.sent)} progressMax={100} />
        <StatCard icon={CursorArrowRaysIcon} label={t('r_clicked')} value={<bdi dir="ltr">{pct(stats.clicked, stats.sent)}%</bdi>} sub={fmtNumber(stats.clicked)} subTone="success" progress={pct(stats.clicked, stats.sent)} progressMax={100} />
        <StatCard icon={ExclamationTriangleIcon} label={t('r_bounced')} value={fmtNumber(stats.bounced)} sub={stats.complained ? `${t('r_complained')}: ${fmtNumber(stats.complained)}` : t('of_sent', { p: pct(stats.bounced, stats.sent) })} subTone={stats.bounced ? 'warning' : 'muted'} />
        <StatCard icon={XCircleIcon} label={t('r_unsubscribed')} value={fmtNumber(stats.unsubscribed)} sub={t('of_sent', { p: pct(stats.unsubscribed, stats.sent) })} />
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_480px]">
        <Card padding="none">
          <SectionHeader title={t('recipients_title')} icon={UserGroupIcon} />
          <div className="-mx-1 overflow-x-auto border-b border-line-soft px-6 py-3">
            <Tabs size="sm" variant="segmented" value={filter} onChange={v => setFilter(v as Filter)} aria-label={t('recipients_title')}
              tabs={(['all', 'opened', 'clicked', 'bounced', 'failed'] as Filter[]).map(f => ({ id: f, label: t(`filter_${f}` as Key) }))} />
          </div>
          <DataTable<RecipientRow> rows={rows} loading={recipients.isLoading} rowKey={r => r.id} minWidth={560} caption={t('recipients_title')}
            empty={<p className="px-5 py-8 text-center text-sm text-muted">{t('no_recipients')}</p>}
            columns={[
              { key: 'r', header: t('col_recipient'), cell: r => <div className="max-w-[13rem] sm:max-w-none"><p className="truncate font-medium text-ink" dir="auto">{r.name || r.email}</p>{r.name && <p className="truncate text-xs text-muted" dir="ltr">{r.email}</p>}</div> },
              { key: 's', header: t('col_status'), cell: r => <div className="flex flex-col items-start gap-0.5"><Badge tone={RECIPIENT_TONE[r.status] || 'neutral'} size="sm">{t(`rs_${r.status}` as Key)}</Badge>{r.error && r.status !== 'sent' && <span className="max-w-[220px] truncate text-[11px] text-muted" title={r.error}>{emailErrorText(r.error, lang)}</span>}</div> },
              { key: 'a', header: t('col_activity'), hideBelow: 'sm', cell: r => (
                <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[12.5px] text-muted">
                  {r.open_count > 0 && <span className={cn('inline-flex items-center gap-1')}><EnvelopeOpenIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('opens_n', { n: fmtNumber(r.open_count) })}</span>}
                  {r.click_count > 0 && <span className="inline-flex items-center gap-1 text-success"><CursorArrowRaysIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('clicks_n', { n: fmtNumber(r.click_count) })}</span>}
                  {!r.open_count && !r.click_count && <span>{r.sent_at ? fmtRelative(r.sent_at) : '—'}</span>}
                </div>
              ) },
            ]} />
          {recipients.hasNextPage && <div className="flex justify-center border-t border-line-soft p-3"><Button size="sm" variant="secondary" loading={recipients.isFetchingNextPage} onClick={() => recipients.fetchNextPage()}>{t('load_more')}</Button></div>}
        </Card>
        <Card padding="none" className="xl:sticky xl:top-20">
          <SectionHeader title={t('preview_title')} icon={EyeIcon} />
          <div className="p-4 sm:p-5">
            <EmailPreview blocks={blocks} subject={c.subject} preheader={c.preheader} lang={c.language} fromName={c.from_name || s?.provider_config?.from_name || s?.company_name || ''}
              company={s?.company_name || ''} address={s?.physical_address || ''} brandColor={s?.brand_color || '#0B8A92'} />
          </div>
        </Card>
      </div>
      <ConfirmDialog open={stopOpen} onClose={() => setStopOpen(false)} onConfirm={stop} destructive title={t('cancel_title')} description={t('cancel_desc')} confirmLabel={t('cancel_sending')} />
    </>
  )
}
