import { symbolOrder } from '@/lib/symbol-order'
import React, { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import Link from 'next/link'
import { useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowDownLeftIcon, ArrowPathIcon, ArrowUpRightIcon, BriefcaseIcon, CalendarDaysIcon, ChatBubbleLeftRightIcon, CheckIcon,
  ChevronDownIcon, ClipboardDocumentCheckIcon, Cog6ToothIcon, EnvelopeIcon, FlagIcon, GlobeAltIcon, IdentificationIcon,
  LockClosedIcon, PencilIcon, PhoneIcon, PlusIcon, SparklesIcon, TagIcon, UserCircleIcon, VariableIcon, ChartBarIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import {
  Avatar, Badge, Button, Card, CardHeader, Dropdown, EmptyState, Field, Input, PageHeader, Select, Skeleton, StatusPill, cn,
} from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { Notice } from '@/components/settings/Shared'
import { errorStatus } from '@/components/campaigns/shared'
import { NoteComposer, PinnedNotes, notesChanged, type NoteData } from '@/components/crm/Notes'
import { RemindMeButton } from '@/components/crm/RemindMe'
import { TaskModal } from '@/components/crm/TaskModal'
import { TaskRow, type TaskRowData } from '@/components/crm/TaskRow'
import { Timeline } from '@/components/crm/Timeline'
import { ContactAiCard } from '@/components/ai-crm/ContactAiCard'
import {
  ScoreRing, SourceLabel, StageBadge, contactName, crmErrorText, formerMember, useCrmT, type CrmKey, type CrmPlan, type Person,
} from '@/components/crm/shared'
import { LIFECYCLE_STAGES, PER_OCCURRENCE_RULES, scoreBand, type ScoreLine, type ScoreRules } from '@/lib/crm/core'
import { useT } from '@/lib/i18n-local'
import { OWN_CHANNELS, OWN_FORMS, sourceDetailText } from '@/lib/crm/source-detail'
import dict from '@/locales/dashboard/crm/profile'
import { phoneText } from '@/lib/channels/phone-display'
import scoreDict from '@/locales/dashboard/crm/score'
import { useLifecycleLabels } from '@/components/onboarding/useLifecycleLabels'

type Key = keyof typeof dict.en
type SKey = keyof typeof scoreDict.en

interface FieldDef { id: string; key: string; label: string; type: string; options: string[]; currency: string | null }
interface Profile {
  contact: Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  fields: FieldDef[]
  people: Person[]
  me: string
  plan: CrmPlan
  can: { inbox: boolean; campaigns: boolean; edit: boolean }
  stats: { total: number; inbound: number; outbound: number; last_activity: string | null }
  open_tasks: TaskRowData[]
  deals: Array<{ id: string; title: string; stage: string | null; status: string; value: number | null; currency: string | null }>
  pinned_notes: NoteData[]
  lifecycle_history: Array<{ id: string; from_stage: string | null; to_stage: string; reason: string; changed_by: string | null; created_at: string }>
  score: { score: number; breakdown: ScoreLine[]; updated_at: string | null; rules: ScoreRules | null }
}

/* ── Custom fields ───────────────────────────────────────── */

function FieldsCard({ contactId, fields, values, canEdit, onSaved }: {
  contactId: string; fields: FieldDef[]; values: Record<string, string>; canEdit: boolean; onSaved: () => void
}) {
  const { t, fmtNumber, fmtDate, locale } = useT(dict)
  const { t: tc } = useCrmT()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const known = new Set(fields.map(f => f.key))
  const others = Object.entries(values || {}).filter(([k]) => !known.has(k))

  const show = (f: FieldDef, v: string | undefined) => {
    if (v === undefined || v === '') return <span className="text-muted">—</span>
    if (f.type === 'number') return <span className="tabular">{fmtNumber(Number(v))}</span>
    if (f.type === 'currency') {
      let s = v
      try { s = symbolOrder(new Intl.NumberFormat(locale, { style: 'currency', currency: f.currency || 'USD' }).format(Number(v))) } catch { /* keep raw */ }
      return <span className="tabular" dir="ltr">{s}</span>
    }
    if (f.type === 'date') return <span>{fmtDate(`${v}T12:00:00`)}</span>
    if (f.type === 'file') return <a href={v} target="_blank" rel="noopener noreferrer" className="truncate text-brand-ink hover:underline" dir="ltr">{v.split('/').pop() || v}</a>
    return <span dir="auto">{v}</span>
  }

  const save = async () => {
    setBusy(true)
    setErrors({})
    const body: Record<string, string | null> = {}
    for (const f of fields) if ((draft[f.key] ?? '') !== (values[f.key] ?? '')) body[f.key] = draft[f.key] || null
    try {
      if (Object.keys(body).length) await axios.patch(`/api/crm/contacts/${contactId}`, { fields: body })
      toast.success(t('fields_saved'))
      setEditing(false)
      onSaved()
    } catch (e) {
      const d = (e as { response?: { data?: { fields?: Record<string, string> } } })?.response?.data
      if (d?.fields) setErrors(d.fields)
      else toast.error(crmErrorText(e, tc))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card>
      <CardHeader title={t('fields_title')} icon={VariableIcon}
        action={canEdit && fields.length > 0 && !editing ? <Button size="icon-sm" variant="ghost" icon={PencilIcon} aria-label={t('fields_edit')} title={t('fields_edit')} onClick={() => { setDraft({ ...values }); setEditing(true) }} /> : undefined} />
      <p className="mt-1 text-xs text-muted">{t('fields_sub', { key: '{key}' })}</p>
      <div className="mt-4">
        {fields.length === 0 && others.length === 0 ? (
          <div className="flex flex-col items-start gap-3">
            <p className="text-sm text-muted">{t('fields_empty')}</p>
            {canEdit && <Button size="sm" variant="secondary" icon={Cog6ToothIcon} href="/dashboard/crm/settings">{t('fields_define')}</Button>}
          </div>
        ) : editing ? (
          <form className="space-y-3" onSubmit={e => { e.preventDefault(); save() }}>
            {fields.map(f => (
              <Field key={f.id} label={f.label} error={errors[f.key] ? t('field_invalid') : undefined}>
                {f.type === 'select' ? (
                  <Select size="sm" value={draft[f.key] || ''} onChange={e => setDraft(d => ({ ...d, [f.key]: e.target.value }))}
                    options={[{ value: '', label: '—' }, ...f.options.map(o => ({ value: o, label: o }))]} />
                ) : (
                  <Input size="sm" dir={f.type === 'text' ? 'auto' : 'ltr'}
                    type={f.type === 'date' ? 'date' : f.type === 'number' || f.type === 'currency' ? 'number' : f.type === 'file' ? 'url' : 'text'}
                    step={f.type === 'currency' ? '0.01' : 'any'} placeholder={f.type === 'file' ? t('field_file_ph') : undefined}
                    endAdornment={f.type === 'currency' && f.currency ? <span className="text-xs text-muted">{f.currency}</span> : undefined}
                    value={draft[f.key] || ''} onChange={e => setDraft(d => ({ ...d, [f.key]: e.target.value }))} />
                )}
              </Field>
            ))}
            <div className="flex justify-end gap-2 pt-1">
              <Button size="sm" variant="secondary" onClick={() => { setEditing(false); setErrors({}) }}>{tc('cancel')}</Button>
              <Button size="sm" type="submit" loading={busy}>{tc('save')}</Button>
            </div>
          </form>
        ) : (
          <dl className="divide-y divide-line-soft rounded-card border border-line-soft text-sm">
            {fields.map(f => (
              <div key={f.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <dt className="shrink-0 text-muted">{f.label}</dt>
                <dd className="min-w-0 truncate text-end text-ink">{show(f, values[f.key])}</dd>
              </div>
            ))}
            {others.map(([k, v]) => (
              <div key={k} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <dt><code dir="ltr" className="font-mono text-[12.5px] text-chip-ink">{`{${k}}`}</code></dt>
                <dd className="min-w-0 truncate text-end text-ink" dir="auto">{String(v ?? '') || '—'}</dd>
              </div>
            ))}
          </dl>
        )}
      </div>
    </Card>
  )
}

/* ── Lead score ──────────────────────────────────────────── */

function ScoreCard({ contactId, score, enabled, onUpdated }: { contactId: string; score: Profile['score']; enabled: boolean; onUpdated: () => void }) {
  const { t, fmtRelative, fmtNumber } = useT(dict)
  const { t: ts } = useT(scoreDict)
  const { t: tc } = useCrmT()
  const [busy, setBusy] = useState(false)
  if (!enabled) return (
    <Card variant="muted">
      <CardHeader title={t('score_title')} icon={ChartBarIcon} />
      <p className="mt-3 text-sm text-muted">{t('score_upsell')}</p>
      <Button size="sm" variant="secondary" icon={SparklesIcon} href="/dashboard/billing" className="mt-3">{tc('upgrade')}</Button>
    </Card>
  )
  const recalc = async () => {
    setBusy(true)
    try { await axios.post(`/api/crm/contacts/${contactId}/score`); toast.success(t('score_done')); onUpdated() } catch (e) { toast.error(crmErrorText(e, tc)) } finally { setBusy(false) }
  }
  const band = scoreBand(score.score)
  return (
    <Card>
      <CardHeader title={t('score_title')} icon={ChartBarIcon}
        action={<Button size="icon-sm" variant="ghost" icon={ArrowPathIcon} loading={busy} onClick={recalc} aria-label={t('score_recalc')} title={t('score_recalc')} />} />
      <p className="mt-1 text-xs text-muted">{t('score_sub')}</p>
      <div className="mt-4 flex items-center gap-4">
        <ScoreRing score={score.score} size={64} />
        <div>
          <p className="text-lg font-bold text-ink">{tc(`band_${band}` as CrmKey)}</p>
          {score.updated_at && <p className="text-xs text-muted">{t('score_updated', { when: fmtRelative(score.updated_at) })}</p>}
        </div>
      </div>
      <p className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-muted">{t('score_rules')}</p>
      {score.breakdown.length === 0 ? (
        <p className="text-sm text-muted">{t('score_nothing')}</p>
      ) : (
        <ul className="space-y-2 text-sm">
          {score.breakdown.map(l => (
            <li key={l.rule} className="flex items-start justify-between gap-3">
              <span className="min-w-0">
                <span className="block text-ink">{ts(`rule_${l.rule}` as SKey)}{PER_OCCURRENCE_RULES.includes(l.rule) && <span className="text-muted"> {ts('times', { n: fmtNumber(l.count) })}</span>}</span>
                <span className="block text-xs text-muted">{ts(`rule_${l.rule}_desc` as SKey)}</span>
              </span>
              <span className={cn('shrink-0 font-semibold tabular', l.points < 0 ? 'text-danger' : 'text-success')} dir="ltr">{l.points > 0 ? '+' : ''}{fmtNumber(l.points)}</span>
            </li>
          ))}
        </ul>
      )}
      <Link href="/dashboard/crm/settings#scoring" className="mt-3 inline-block text-xs font-medium text-brand-ink hover:underline">{t('score_edit_rules')}</Link>
    </Card>
  )
}

/* ── Page ────────────────────────────────────────────────── */

export default function CrmContactPage() {
  const { t, fmtNumber, fmtDate, fmtDateTime, fmtRelative } = useT(dict)
  const { t: tc } = useCrmT()
  const { label: lcl } = useLifecycleLabels()
  const router = useRouter()
  const id = typeof router.query.id === 'string' ? router.query.id : ''
  const qc = useQueryClient()
  const [taskOpen, setTaskOpen] = useState(false)
  const [editTask, setEditTask] = useState<TaskRowData | null>(null)

  const q = useQuery<Profile>(['crm-contact', id], () => axios.get(`/api/crm/contacts/${id}`).then(r => r.data), { enabled: !!id, retry: false })
  const refresh = () => { qc.invalidateQueries(['crm-contact', id]); qc.invalidateQueries(['crm-timeline', id]) }
  const d = q.data
  const c = d?.contact
  const canEdit = !!d?.can.edit
  const isManager = d ? d.people.find(p => p.id === d.me)?.role === 'owner' || d.people.find(p => p.id === d.me)?.role === 'admin' : false

  useEffect(() => { if (router.asPath.includes('#notes')) document.getElementById('notes')?.scrollIntoView() }, [router.asPath, d])

  const patch = async (body: Record<string, unknown>, ok: string) => {
    try { await axios.patch(`/api/crm/contacts/${id}`, body); toast.success(ok); refresh(); qc.invalidateQueries('crm-contacts') } catch (e) { toast.error(crmErrorText(e, tc)) }
  }
  const addNote = async (body: string) => {
    try { await axios.post('/api/crm/notes', { contact_id: id, body }); toast.success(tc('note_added')); notesChanged(qc, id); return true } catch (e) { toast.error(crmErrorText(e, tc)); return false }
  }

  const sourceDetail = sourceDetailText(c?.source_detail, (kind, code) =>
    ((kind === 'form' ? OWN_FORMS : OWN_CHANNELS) as readonly string[]).includes(code) ? t(`sd_${code}` as 'sd_booking') : null)

  if (!id || q.isLoading) return (
    <DashboardLayout title={t('eyebrow')}>
      <div className="space-y-5" aria-busy="true" aria-label={tc('loading')}>
        <Skeleton className="h-10 w-64" />
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[360px_minmax(0,1fr)]">
          <div className="space-y-4"><Skeleton className="h-80 rounded-panel" /><Skeleton className="h-48 rounded-panel" /></div>
          <div className="space-y-4"><Skeleton className="h-40 rounded-panel" /><Skeleton className="h-96 rounded-panel" /></div>
        </div>
      </div>
    </DashboardLayout>
  )

  if (!d || !c) return (
    <DashboardLayout title={t('not_found_title')}>
      <div className="space-y-6">
        <PageHeader back={{ href: '/dashboard/crm/contacts', label: t('back') }} title={t('eyebrow')} />
        {q.isError && errorStatus(q.error) !== 404 ? (
          <Card><LoadError title={t('load_failed')} description={crmErrorText(q.error, tc)} onRetry={() => q.refetch()} /></Card>
        ) : (
          <EmptyState variant="card" icon={UserCircleIcon} title={t('not_found_title')} description={t('not_found_desc')}
            action={<Button href="/dashboard/crm/contacts">{t('back')}</Button>} />
        )}
      </div>
    </DashboardLayout>
  )

  const name = contactName(c) || tc('no_name')
  const state = c.is_blocked ? { label: t('st_blocked'), tone: 'danger' as const } : c.opted_out ? { label: t('st_opted_out'), tone: 'warning' as const } : { label: t('st_active'), tone: 'success' as const }

  return (
    <DashboardLayout title={name}>
      <div className="space-y-6">
        <PageHeader back={{ href: '/dashboard/crm/contacts', label: t('back') }} eyebrow={t('eyebrow')}
          title={c.name || (phoneText(c.phone) ? <bdi dir="ltr">{phoneText(c.phone)}</bdi> : tc('no_name'))}
          actions={<>
            {d.can.inbox && <Button icon={ChatBubbleLeftRightIcon} href={`/dashboard/chat?contact=${id}`}>{t('open_chat')}</Button>}
            {canEdit && <RemindMeButton contactId={id} contactLabel={name} variant="button" />}
            {canEdit && <Button variant="secondary" icon={PlusIcon} onClick={() => setTaskOpen(true)} className="hidden sm:inline-flex">{t('new_task')}</Button>}
          </>} />

        {!canEdit && <Notice tone="info" icon={LockClosedIcon}>{tc('view_only')}</Notice>}

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[360px_minmax(0,1fr)]">
          {/* ── Left column ── */}
          <div className="space-y-4">
            <Card padding="none" className="overflow-hidden">
              <div className="relative h-20 bg-deep-hero" aria-hidden="true">
                <div className="absolute -end-8 -top-10 h-32 w-32 rounded-full bg-brand-green/25 blur-2xl" />
              </div>
              <div className="-mt-10 px-5 pb-5">
                <div className="flex items-end justify-between gap-3">
                  <div className="w-fit rounded-full ring-4 ring-surface"><Avatar name={name} size="xl" /></div>
                </div>
                <h2 className="mt-3 text-lg font-bold text-ink" dir="auto">{c.name || tc('no_name')}</h2>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <StageBadge stage={c.lifecycle_stage} />
                  <StatusPill tone={state.tone}>{state.label}</StatusPill>
                </div>

                <dl className="mt-4 space-y-2.5 text-sm">
                  {phoneText(c.phone) && <div className="flex items-center gap-2.5"><PhoneIcon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" /><dt className="sr-only">{t('phone')}</dt><dd dir="ltr" className="min-w-0 truncate text-start font-mono text-[13px] text-ink">{phoneText(c.phone)}</dd></div>}
                  <div className="flex items-center gap-2.5"><EnvelopeIcon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" /><dt className="sr-only">{t('email')}</dt><dd dir="ltr" className={cn('min-w-0 truncate text-start text-[13px]', c.email ? 'text-ink' : 'text-muted')}>{c.email || '—'}</dd></div>
                  <div className="flex items-center gap-2.5"><CalendarDaysIcon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" /><dt className="sr-only">{t('added', { date: '' })}</dt><dd className="text-[13px] text-muted">{t('added', { date: fmtDate(c.created_at) })}{d.stats.last_activity ? ` · ${t('last_activity', { when: fmtRelative(d.stats.last_activity) })}` : ''}</dd></div>
                  <div className="flex items-start gap-2.5"><GlobeAltIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" /><dt className="sr-only">{t('source')}</dt>
                    <dd className="min-w-0 text-[13px] text-body"><span className="text-muted">{t('source')}: </span><SourceLabel source={c.source} />{sourceDetail && <span className="block truncate text-xs text-muted" dir="auto">{sourceDetail}</span>}</dd></div>
                  {Array.isArray(c.tags) && c.tags.length > 0 && (
                    <div className="flex items-start gap-2.5"><TagIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-hidden="true" /><dt className="sr-only">{t('tags')}</dt>
                      <dd className="flex flex-wrap gap-1">{(c.tags as string[]).map(tag => <Badge key={tag} tone="brand" size="sm"><bdi>{tag}</bdi></Badge>)}</dd></div>
                  )}
                </dl>

                <div className="mt-4 grid grid-cols-2 gap-3 border-t border-line-soft pt-4">
                  <Field label={t('stage')}>
                    {canEdit ? (
                      <Dropdown label={t('stage_change')} align="start" width="w-52" triggerClassName="w-full"
                        trigger={<span className="flex h-9 w-full items-center justify-between gap-2 rounded-btn border border-line bg-surface px-2.5 text-[13px] text-ink hover:border-line-strong"><span className="truncate">{lcl(c.lifecycle_stage || 'lead', tc(`stage_${c.lifecycle_stage || 'lead'}` as CrmKey))}</span><ChevronDownIcon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" /></span>}
                        items={LIFECYCLE_STAGES.map(s => ({
                          label: lcl(s, tc(`stage_${s}` as CrmKey)), icon: s === c.lifecycle_stage ? CheckIcon : FlagIcon, selected: s === c.lifecycle_stage,
                          onClick: () => s !== c.lifecycle_stage && patch({ lifecycle_stage: s }, t('stage_changed', { stage: lcl(s, tc(`stage_${s}` as CrmKey)) })),
                        }))} />
                    ) : <StageBadge stage={c.lifecycle_stage} />}
                  </Field>
                  <Field label={t('owner')}>
                    <Select size="sm" value={c.owner_id || ''} disabled={!canEdit} onChange={e => patch({ owner_id: e.target.value || null }, t('owner_changed'))}
                      options={[{ value: '', label: tc('unassigned') }, ...d.people.map(p => ({ value: p.id, label: p.id === d.me ? tc('you') : p.name })), ...formerMember(d.people, c.owner_id, tc('former_member'))]} />
                  </Field>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-2 text-center">
                  <div className="rounded-card bg-surface-2 py-2.5">
                    <p className="flex items-center justify-center gap-1 text-lg font-bold text-ink tabular"><ArrowDownLeftIcon className="h-4 w-4 text-brand-ink rtl:-scale-x-100" aria-hidden="true" />{fmtNumber(d.stats.inbound)}</p>
                    <p className="text-[11.5px] text-muted">{t('inbound')}</p>
                  </div>
                  <div className="rounded-card bg-surface-2 py-2.5">
                    <p className="flex items-center justify-center gap-1 text-lg font-bold text-ink tabular"><ArrowUpRightIcon className="h-4 w-4 text-brand-ink rtl:-scale-x-100" aria-hidden="true" />{fmtNumber(d.stats.outbound)}</p>
                    <p className="text-[11.5px] text-muted">{t('outbound')}</p>
                  </div>
                </div>
                <Link href={`/dashboard/contacts/${id}`} className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-brand-ink hover:underline">
                  <IdentificationIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('contact_page')}
                </Link>
              </div>
            </Card>

            <ScoreCard contactId={id} score={d.score} enabled={d.plan.allow_lead_scoring} onUpdated={refresh} />

            <FieldsCard contactId={id} fields={d.fields} values={(c.variables || {}) as Record<string, string>} canEdit={canEdit} onSaved={refresh} />

            <Card>
              <CardHeader title={t('history_title')} icon={FlagIcon} />
              {d.lifecycle_history.length === 0 ? (
                <p className="mt-3 text-sm text-muted">{t('history_empty')}</p>
              ) : (
                <ol className="mt-4 space-y-3">
                  {d.lifecycle_history.map(h => (
                    <li key={h.id} className="flex items-start gap-3 text-sm">
                      <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-violet" aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="flex flex-wrap items-center gap-1.5">
                          {h.from_stage && <><StageBadge stage={h.from_stage} size="sm" /><span className="text-muted rtl:-scale-x-100" aria-hidden="true">→</span></>}
                          <StageBadge stage={h.to_stage} size="sm" />
                        </p>
                        <p className="mt-0.5 text-xs text-muted">
                          {fmtDateTime(h.created_at)} · {t(`reason_${h.reason}` as Key)}{h.changed_by ? ` · ${t('history_by', { name: d.people.find(p => p.id === h.changed_by)?.name || '—' })}` : ''}
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </Card>
          </div>

          {/* ── Right column ── */}
          <div className="min-w-0 space-y-4">
            <ContactAiCard contactId={id} canEdit={canEdit} />

            <Card padding="none">
              <CardHeader className="px-5 pt-5 sm:px-6" title={t('tasks_title')} icon={ClipboardDocumentCheckIcon}
                action={canEdit ? <Button size="xs" variant="ghost" icon={PlusIcon} onClick={() => setTaskOpen(true)}>{t('new_task')}</Button> : undefined} />
              {d.open_tasks.length === 0 ? (
                <p className="px-5 pb-5 pt-3 text-sm text-muted sm:px-6">{t('tasks_empty')}</p>
              ) : (
                <ul className="mt-2 divide-y divide-line-soft border-t border-line-soft">
                  {d.open_tasks.map(task => (
                    <TaskRow key={task.id} task={{ ...task, assignee: d.people.find(p => p.id === task.assignee_id) || null }} me={d.me} canEdit={canEdit}
                      onEdit={x => canEdit && setEditTask(x)} hideContact compact />
                  ))}
                </ul>
              )}
            </Card>

            {d.deals.length > 0 && (
              <Card padding="none">
                <CardHeader className="px-5 pt-5 sm:px-6" title={t('deals_title')} icon={BriefcaseIcon} />
                <ul className="mt-2 divide-y divide-line-soft border-t border-line-soft">
                  {d.deals.map(deal => (
                    <li key={deal.id} className="flex items-center justify-between gap-3 px-5 py-3 sm:px-6">
                      <span className="min-w-0 truncate text-sm font-medium text-ink" dir="auto">{deal.title}</span>
                      <Badge tone={deal.status === 'won' ? 'success' : deal.status === 'lost' ? 'danger' : 'brand'} size="sm">
                        {deal.status === 'won' ? t('deal_won') : deal.status === 'lost' ? t('deal_lost') : deal.stage || t('deal_open')}
                      </Badge>
                    </li>
                  ))}
                </ul>
              </Card>
            )}

            <Card id="notes">
              <CardHeader title={t('activity')} icon={SparklesIcon} />
              {canEdit && (
                <div className="mt-4">
                  <NoteComposer people={d.people} me={d.me} onSubmit={addNote} />
                </div>
              )}
              {d.pinned_notes?.length > 0 && (
                <div className="mt-5"><PinnedNotes contactId={id} notes={d.pinned_notes} people={d.people} me={d.me} canEdit={canEdit} isManager={isManager} /></div>
              )}
              <div className={cn(canEdit || d.pinned_notes?.length > 0 ? 'mt-5 border-t border-line-soft pt-5' : 'mt-4')}>
                <Timeline contactId={id} people={d.people} me={d.me} canEdit={canEdit} isManager={isManager} hasDeals={d.deals.length > 0} />
              </div>
            </Card>
          </div>
        </div>
      </div>

      <TaskModal open={taskOpen || !!editTask} task={editTask} onClose={() => { setTaskOpen(false); setEditTask(null) }}
        defaults={{ contact_id: id }} contactLabel={name} />
    </DashboardLayout>
  )
}
