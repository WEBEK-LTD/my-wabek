// Google reviews monitoring — page sections (crm/channels, roadmap #110).
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import {
  ArrowPathIcon, ArrowTopRightOnSquareIcon, BellAlertIcon, BookmarkIcon, ChatBubbleLeftRightIcon, CheckCircleIcon, Cog6ToothIcon,
  ExclamationTriangleIcon, LifebuoyIcon, MapPinIcon, PencilSquareIcon, PlusIcon, StarIcon, TicketIcon, TrashIcon, LinkIcon, LinkSlashIcon,
} from '@heroicons/react/24/outline'
import { Avatar, Badge, Button, Card, ConfirmDialog, Dropdown, EmptyState, Field, Input, Modal, ProgressBar, Select, Skeleton, Switch, Textarea, Tooltip, cn } from '@/components/ui'
import { SectionHeader, Stars } from '@/components/growth/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/reviews'
import { fillTemplate, isNegative, REPLY_MAX } from '@/lib/google-reviews/core'

export interface GReview {
  id: string; review_id: string; star: number | null; comment: string | null; reviewer_name: string | null; reviewer_photo_url: string | null
  is_anonymous: boolean; review_created_at: string | null; review_updated_at: string | null; reply: string | null; reply_updated_at: string | null
  ticket_id: string | null; ticket_number: number | null; request_id: string | null; contact_id: string | null
}
export interface GConnection {
  google_email: string | null; account_name: string | null; location_name: string | null; location_title: string | null; location_address: string | null
  review_url: string | null; maps_url: string | null; alerts_enabled: boolean; negative_threshold: number; auto_ticket: boolean
  total_review_count: number | null; average_rating: number | null; last_synced_at: string | null; last_sync_error: string | null; connected_at: string | null; importing: boolean
}
export interface GTemplate { id: string; name: string; body: string }
export interface GStats { total: number; average: number | null; byStar: Record<string, number>; replied: number; responseRate: number | null; unanswered: number; newThisMonth: number; negative: number }
export interface GSummary { available: boolean; requests_sent: number; requests_clicked: number; reviews_received: number; reviews_attributed: number }

export const QK = 'google-reviews'
const errCode = (e: unknown) => (e as { response?: { data?: { code?: string } } })?.response?.data?.code
/** Google has to be connected (again) first. */
export const needsGoogle = (code?: string) => code === 'google_auth' || code === 'not_connected'

/* ── Connect ─────────────────────────────────────────────────────────────── */

export function ConnectCard({ configured, canEdit }: { configured: boolean; canEdit: boolean }) {
  const { t } = useT(messages)
  const [busy, setBusy] = useState(false)
  const connect = async () => {
    setBusy(true)
    try {
      const { data } = await axios.post('/api/google-reviews/connect')
      if (data?.url) window.location.href = data.url
      else setBusy(false)
    } catch {
      toast.error(t('r_failed'))
      setBusy(false)
    }
  }
  if (!configured) {
    return (
      <Card padding="lg" className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-warning-bg text-warning"><Cog6ToothIcon className="h-6 w-6" aria-hidden="true" /></span>
        <div className="min-w-0">
          <h2 className="text-[17px] font-semibold text-ink">{t('not_configured_title')}</h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">{t('not_configured_desc')}</p>
        </div>
      </Card>
    )
  }
  const bullets = [
    { icon: BellAlertIcon, text: t('connect_b1') },
    { icon: ChatBubbleLeftRightIcon, text: t('connect_b2') },
    { icon: LifebuoyIcon, text: t('connect_b3') },
  ]
  return (
    <Card padding="none" className="overflow-hidden">
      <div className="grid gap-0 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-5 p-6 sm:p-8">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-gradient text-[#04282C] shadow-glow"><StarIcon className="h-6 w-6" aria-hidden="true" /></span>
          <div>
            <h2 className="text-xl font-bold text-ink sm:text-2xl">{t('connect_title')}</h2>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">{t('connect_desc')}</p>
          </div>
          <ul className="flex flex-col gap-3">
            {bullets.map(b => (
              <li key={b.text} className="flex items-start gap-3 text-sm text-body">
                <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-chip text-brand-ink"><b.icon className="h-4 w-4" aria-hidden="true" /></span>
                <span className="pt-1">{b.text}</span>
              </li>
            ))}
          </ul>
          <div className="flex flex-col gap-2">
            <Button size="lg" className="self-start" loading={busy} disabled={!canEdit} onClick={connect}>{busy ? t('connecting') : t('connect_btn')}</Button>
            <p className="max-w-xl text-xs leading-relaxed text-muted">{t('connect_note')}</p>
          </div>
        </div>
        <div aria-hidden="true" className="hidden flex-col justify-center gap-3 border-s border-line-soft bg-surface-2 p-8 lg:flex">
          {[5, 4, 2].map((s, i) => (
            <div key={s} className={cn('rounded-card border border-line bg-surface p-4 shadow-card', i === 1 && 'ms-6', i === 2 && 'ms-2')}>
              <div className="flex items-center gap-2.5">
                <span className="h-8 w-8 rounded-full bg-chip" />
                <div className="flex flex-col gap-1.5"><span className="h-2 w-24 rounded-full bg-line" /><Stars value={s} /></div>
              </div>
              <div className="mt-3 flex flex-col gap-1.5"><span className="h-2 w-full rounded-full bg-line-soft" /><span className="h-2 w-2/3 rounded-full bg-line-soft" /></div>
            </div>
          ))}
        </div>
      </div>
    </Card>
  )
}

/* ── Location picker ─────────────────────────────────────────────────────── */

interface Loc { account: string; account_label: string; name: string; title: string; address: string | null }

export function LocationPicker({ email, current, canEdit, onCancel, onReconnect, onDisconnect }: {
  email: string | null; current?: string | null; canEdit: boolean; onCancel?: () => void; onReconnect: () => void; onDisconnect: () => void
}) {
  const { t } = useT(messages)
  const qc = useQueryClient()
  const { data, isLoading, error, refetch } = useQuery<{ locations: Loc[] }>('google-reviews-locations', () => axios.get('/api/google-reviews/locations').then(r => r.data), { retry: false, staleTime: 60_000 })
  const [chosen, setChosen] = useState<string>('')
  useEffect(() => { if (!chosen && data?.locations?.length) setChosen(current && data.locations.some(l => l.name === current) ? current : data.locations[0].name) }, [data, current, chosen])
  const save = useMutation((l: Loc) => axios.post('/api/google-reviews/locations', { account: l.account, location: l.name }), {
    onSuccess: () => { toast.success(t('pick_saved')); qc.invalidateQueries(QK); onCancel?.() },
    onError: e => void toast.error(needsGoogle(errCode(e)) ? t('err_google_auth') : t('pick_save_failed')),
  })
  const pick = data?.locations.find(l => l.name === chosen)
  return (
    <Card padding="none">
      <SectionHeader title={t('pick_title')} subtitle={email ? t('signed_in_as', { email }) : t('pick_desc')} icon={MapPinIcon} />
      <div className="p-5 sm:p-6">
        {isLoading ? (
          <div className="flex flex-col gap-3" aria-label={t('pick_loading')}><Skeleton className="h-16 rounded-card" /><Skeleton className="h-16 rounded-card" /></div>
        ) : error ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-danger/30 bg-danger-bg px-4 py-3 text-sm text-danger">
            <span className="flex items-center gap-2"><ExclamationTriangleIcon className="h-5 w-5 shrink-0" aria-hidden="true" />{needsGoogle(errCode(error)) ? t('err_google_auth') : t('pick_failed')}</span>
            <Button size="sm" variant="secondary" onClick={() => refetch()}>{t('retry')}</Button>
          </div>
        ) : !data?.locations.length ? (
          <EmptyState icon={MapPinIcon} title={t('pick_empty_title')} description={t('pick_empty_desc')} />
        ) : (
          <fieldset disabled={!canEdit} className="flex flex-col gap-4">
            <legend className="sr-only">{t('pick_title')}</legend>
            <div className="flex max-h-[360px] flex-col gap-2 overflow-y-auto">
              {data.locations.map(l => (
                <label key={`${l.account}/${l.name}`} className={cn('flex cursor-pointer items-start gap-3 rounded-card border px-4 py-3 transition-colors',
                  chosen === l.name ? 'border-brand-teal bg-chip/60' : 'border-line hover:border-line-strong')}>
                  <input type="radio" name="gbp-location" className="mt-1 accent-[rgb(var(--brand-teal))]" checked={chosen === l.name} onChange={() => setChosen(l.name)} />
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-ink" dir="auto">{l.title}</span>
                    <span className="block truncate text-xs text-muted" dir="auto">{l.address || l.account_label}</span>
                  </span>
                </label>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {onCancel && <Button variant="ghost" onClick={onCancel}>{t('pick_cancel')}</Button>}
              <Button loading={save.isLoading} disabled={!pick} onClick={() => pick && save.mutate(pick)}>{t('pick_use')}</Button>
            </div>
          </fieldset>
        )}
        {canEdit && !isLoading && (
          <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-line-soft pt-4">
            <Button size="sm" variant="secondary" icon={ArrowPathIcon} onClick={onReconnect}>{t('other_account')}</Button>
            <Button size="sm" variant="ghost" icon={LinkSlashIcon} onClick={onDisconnect}>{t('disconnect')}</Button>
          </div>
        )}
      </div>
    </Card>
  )
}

/* ── Review list item ────────────────────────────────────────────────────── */

export function ReviewItem({ r, conn, templates, canEdit }: { r: GReview; conn: GConnection; templates: GTemplate[]; canEdit: boolean }) {
  const { t, fmtRelative, fmtDateTime } = useT(messages)
  const qc = useQueryClient()
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState('')
  const [confirmDel, setConfirmDel] = useState(false)
  const areaRef = useRef<HTMLTextAreaElement>(null)
  const negative = isNegative(r.star, conn.negative_threshold)
  const name = r.is_anonymous || !r.reviewer_name ? t('anonymous') : r.reviewer_name
  const edited = !!r.review_updated_at && !!r.review_created_at && Date.parse(r.review_updated_at) - Date.parse(r.review_created_at) > 60_000

  const refused = (e: unknown) => {
    const code = errCode(e)
    toast.error(code === 'review_gone' ? t('review_gone') : needsGoogle(code) ? t('err_google_auth') : t('reply_failed'))
    if (code === 'review_gone') { setEditing(false); setConfirmDel(false); qc.invalidateQueries(QK) }
  }
  const publish = useMutation(() => axios.post('/api/google-reviews/reply', { id: r.id, comment: text.trim() }), {
    onSuccess: () => { toast.success(t('reply_published')); setEditing(false); qc.invalidateQueries(QK) },
    onError: refused,
  })
  const remove = useMutation(() => axios.delete('/api/google-reviews/reply', { params: { id: r.id } }), {
    onSuccess: () => { toast.success(t('reply_deleted')); setConfirmDel(false); qc.invalidateQueries(QK) },
    onError: refused,
  })
  const open = (initial: string) => { setText(initial); setEditing(true); setTimeout(() => areaRef.current?.focus(), 0) }
  const insert = (tpl: GTemplate) => {
    const v = fillTemplate(tpl.body, { name: r.is_anonymous ? null : r.reviewer_name, business: conn.location_title })
    setText(prev => (prev.trim() ? `${prev.trim()}\n\n${v}` : v))
    areaRef.current?.focus()
  }

  return (
    <li className={cn('flex flex-col gap-3 px-5 py-5 sm:px-6', negative && 'bg-danger-bg/40')}>
      <div className="flex items-start gap-3">
        <Avatar name={name} src={r.reviewer_photo_url} size="md" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="truncate text-sm font-semibold text-ink" dir="auto">{name}</span>
            {r.star ? <Stars value={r.star} /> : null}
            <span className="text-xs text-muted" title={fmtDateTime(r.review_created_at)}>{fmtRelative(r.review_created_at)}{edited ? ` · ${t('edited')}` : ''}</span>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {negative && <Badge tone="danger" size="sm" icon={ExclamationTriangleIcon}>{t('badge_negative')}</Badge>}
            {r.ticket_id && (
              <Link href={`/dashboard/tickets/${r.ticket_id}`} className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-teal">
                <Badge tone="info" size="sm" icon={TicketIcon}>{t('badge_ticket', { n: r.ticket_number ?? '—' })}</Badge>
              </Link>
            )}
            {r.request_id && (
              <Tooltip content={t('badge_request_hint')}>
                <span><Badge tone="violet" size="sm" icon={LinkIcon}>{t('badge_request')}</Badge></span>
              </Tooltip>
            )}
          </div>
        </div>
      </div>

      {r.comment
        ? <p className="whitespace-pre-line text-sm leading-relaxed text-body" dir="auto">{r.comment}</p>
        : <p className="text-sm italic text-muted">{t('no_comment')}</p>}

      {r.reply && !editing && (
        <div className="ms-0 flex flex-col gap-1.5 rounded-card border border-line-soft bg-surface-2 px-4 py-3 sm:ms-12">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-brand-ink"><CheckCircleIcon className="h-4 w-4" aria-hidden="true" />{t('your_reply')}<span className="font-normal text-muted">· {fmtRelative(r.reply_updated_at)}</span></span>
            {canEdit && (
              <span className="flex items-center gap-1">
                <Button size="xs" variant="ghost" icon={PencilSquareIcon} onClick={() => open(r.reply || '')}>{t('edit_reply')}</Button>
                <Button size="xs" variant="ghost" icon={TrashIcon} aria-label={t('delete_reply')} onClick={() => setConfirmDel(true)} />
              </span>
            )}
          </div>
          <p className="whitespace-pre-line text-sm leading-relaxed text-body" dir="auto">{r.reply}</p>
        </div>
      )}

      {editing ? (
        <div className="flex flex-col gap-2 sm:ms-12">
          <Textarea ref={areaRef} rows={4} dir="auto" value={text} maxLength={REPLY_MAX} showCount placeholder={t('reply_ph')} aria-label={t('reply')} onChange={e => setText(e.target.value)} />
          <p className="text-xs text-muted">{t('reply_hint')}</p>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Dropdown align="start" width="w-72" label={t('use_template')}
              trigger={<span className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-[13px] font-medium text-ink hover:bg-surface-2"><BookmarkIcon className="h-4 w-4" aria-hidden="true" />{t('use_template')}</span>}
              items={templates.length ? templates.map(tp => ({ label: <span className="truncate" dir="auto">{tp.name}</span>, onClick: () => insert(tp) })) : [{ label: t('no_templates'), disabled: true }]} />
            <span className="flex items-center gap-2">
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>{t('cancel')}</Button>
              <Button size="sm" loading={publish.isLoading} disabled={!text.trim()} onClick={() => publish.mutate()}>{publish.isLoading ? t('publishing') : t('publish')}</Button>
            </span>
          </div>
        </div>
      ) : !r.reply && canEdit ? (
        <div className="sm:ms-12"><Button size="sm" variant="secondary" icon={ChatBubbleLeftRightIcon} onClick={() => open('')}>{t('reply')}</Button></div>
      ) : null}

      <ConfirmDialog open={confirmDel} onClose={() => setConfirmDel(false)} onConfirm={() => remove.mutate()} loading={remove.isLoading}
        title={t('delete_reply_title')} description={t('delete_reply_desc')} confirmLabel={t('delete_reply')} cancelLabel={t('cancel')} destructive />
    </li>
  )
}

export function ReviewListSkeleton() {
  return (
    <ul className="divide-y divide-line-soft" aria-hidden="true">
      {[0, 1, 2].map(i => (
        <li key={i} className="flex flex-col gap-3 px-5 py-5 sm:px-6">
          <div className="flex items-center gap-3"><Skeleton className="h-10 w-10 rounded-full" /><div className="flex flex-1 flex-col gap-2"><Skeleton className="h-3 w-40" /><Skeleton className="h-3 w-24" /></div></div>
          <Skeleton lines={2} />
        </li>
      ))}
    </ul>
  )
}

/* ── Side cards ──────────────────────────────────────────────────────────── */

export function Distribution({ stats, loading }: { stats: GStats | null | undefined; loading?: boolean }) {
  const { t, fmtNumber } = useT(messages)
  const total = stats ? [1, 2, 3, 4, 5].reduce((s, k) => s + (stats.byStar[k] || 0), 0) : 0
  return (
    <Card padding="none">
      <SectionHeader title={t('distribution')} icon={StarIcon} tone="warning" />
      <div className="flex flex-col gap-3 p-5 sm:p-6">
        {loading || !stats ? <Skeleton lines={5} /> : [5, 4, 3, 2, 1].map(s => {
          const n = stats.byStar[s] || 0
          return (
            <div key={s} className="grid grid-cols-[72px_minmax(0,1fr)_44px] items-center gap-3 text-sm">
              <span className="text-muted">{s === 1 ? t('star_1') : t('stars_n', { n: s })}</span>
              <ProgressBar value={total ? Math.round((n / total) * 100) : 0} max={100} size="sm" tone={s <= 2 ? 'danger' : s === 3 ? 'warning' : 'gradient'} aria-label={s === 1 ? t('star_1') : t('stars_n', { n: s })} />
              <span className="text-end tabular-nums text-ink">{fmtNumber(n)}</span>
            </div>
          )
        })}
      </div>
    </Card>
  )
}

export function RequestsCard({ summary }: { summary: GSummary | null | undefined }) {
  const { t, fmtNumber } = useT(messages)
  if (!summary) return null
  const rows = [
    { k: 'req_sent', v: summary.requests_sent },
    { k: 'req_clicked', v: summary.requests_clicked },
    { k: 'req_received', v: summary.reviews_received },
    { k: 'req_attributed', v: summary.reviews_attributed },
  ] as const
  return (
    <Card padding="none">
      <SectionHeader title={t('requests_title')} subtitle={t('requests_sub')} icon={LinkIcon} tone="violet" />
      <div className="flex flex-col gap-4 p-5 sm:p-6">
        {summary.available ? (
          <dl className="grid grid-cols-2 gap-3">
            {rows.map(r => (
              <div key={r.k} className="rounded-card border border-line-soft bg-surface-2 px-3.5 py-3">
                <dt className="text-xs text-muted">{t(r.k)}</dt>
                <dd className="mt-1 text-lg font-semibold tabular-nums text-ink">{fmtNumber(r.v)}</dd>
              </div>
            ))}
          </dl>
        ) : <p className="text-sm text-muted">{t('req_unavailable')}</p>}
        <Link href="/dashboard/reviews" className="inline-flex items-center gap-1.5 self-start text-sm font-medium text-link hover:text-link-hover">
          {t('req_open')}<ArrowTopRightOnSquareIcon className="h-4 w-4 rtl:-scale-x-100" aria-hidden="true" />
        </Link>
      </div>
    </Card>
  )
}

export function SettingsCard({ conn, canEdit }: { conn: GConnection; canEdit: boolean }) {
  const { t } = useT(messages)
  const qc = useQueryClient()
  const initial = { alerts_enabled: conn.alerts_enabled, negative_threshold: conn.negative_threshold, auto_ticket: conn.auto_ticket }
  const [f, setF] = useState(initial)
  useEffect(() => setF({ alerts_enabled: conn.alerts_enabled, negative_threshold: conn.negative_threshold, auto_ticket: conn.auto_ticket }), [conn.alerts_enabled, conn.negative_threshold, conn.auto_ticket])
  const dirty = JSON.stringify(f) !== JSON.stringify(initial)
  const save = useMutation(() => axios.put('/api/google-reviews', f), {
    onSuccess: () => { toast.success(t('saved')); qc.invalidateQueries(QK) },
    onError: () => void toast.error(t('save_failed')),
  })
  return (
    <Card padding="none">
      <SectionHeader title={t('settings')} icon={BellAlertIcon} action={canEdit ? <Button size="sm" loading={save.isLoading} disabled={!dirty} onClick={() => save.mutate()}>{t('save')}</Button> : undefined} />
      <fieldset disabled={!canEdit} className="flex flex-col gap-5 p-5 sm:p-6">
        <Switch checked={f.alerts_enabled} onChange={v => setF({ ...f, alerts_enabled: v })} label={t('s_alerts')} description={t('s_alerts_desc')} />
        <Field label={t('s_threshold')} hint={t('s_threshold_hint')}>
          <Select value={f.negative_threshold} onChange={e => setF({ ...f, negative_threshold: Number(e.target.value) })}
            options={[1, 2, 3].map(n => ({ value: n, label: t(`s_th_${n}` as 's_th_1') }))} />
        </Field>
        <Switch checked={f.auto_ticket} onChange={v => setF({ ...f, auto_ticket: v })} label={t('s_ticket')} description={t('s_ticket_desc')} />
      </fieldset>
    </Card>
  )
}

export function TemplatesCard({ templates, canEdit }: { templates: GTemplate[]; canEdit: boolean }) {
  const { t } = useT(messages)
  const qc = useQueryClient()
  const [edit, setEdit] = useState<GTemplate | 'new' | null>(null)
  const [del, setDel] = useState<GTemplate | null>(null)
  const remove = useMutation((id: string) => axios.delete('/api/google-reviews/templates', { params: { id } }), {
    onSuccess: () => { toast.success(t('t_deleted')); setDel(null); qc.invalidateQueries(QK) },
    onError: () => void toast.error(t('save_failed')),
  })
  return (
    <Card padding="none">
      <SectionHeader title={t('templates')} subtitle={t('templates_sub')} icon={BookmarkIcon} tone="success"
        action={canEdit ? <Button size="icon-sm" variant="secondary" icon={PlusIcon} aria-label={t('t_new')} title={t('t_new')} onClick={() => setEdit('new')} /> : undefined} />
      {templates.length === 0 ? <p className="px-5 py-5 text-sm text-muted sm:px-6">{t('t_empty')}</p> : (
        <ul className="divide-y divide-line-soft">
          {templates.map(tp => (
            <li key={tp.id} className="flex items-start gap-3 px-5 py-3.5 sm:px-6">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-ink" dir="auto">{tp.name}</p>
                <p className="line-clamp-2 text-xs leading-relaxed text-muted" dir="auto">{tp.body}</p>
              </div>
              {canEdit && (
                <span className="flex shrink-0 items-center">
                  <Button size="icon-sm" variant="ghost" icon={PencilSquareIcon} aria-label={t('t_edit')} onClick={() => setEdit(tp)} />
                  <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={t('t_delete')} onClick={() => setDel(tp)} />
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <TemplateModal value={edit} onClose={() => setEdit(null)} />
      <ConfirmDialog open={!!del} onClose={() => setDel(null)} onConfirm={() => { if (del) remove.mutate(del.id) }} loading={remove.isLoading}
        title={t('t_delete_title')} description={t('t_delete_desc', { name: del?.name || '' })} confirmLabel={t('t_delete')} cancelLabel={t('cancel')} destructive />
    </Card>
  )
}

function TemplateModal({ value, onClose }: { value: GTemplate | 'new' | null; onClose: () => void }) {
  const { t } = useT(messages)
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [body, setBody] = useState('')
  useEffect(() => {
    if (value && value !== 'new') { setName(value.name); setBody(value.body) } else { setName(''); setBody('') }
  }, [value])
  const save = useMutation(() => value && value !== 'new'
    ? axios.put('/api/google-reviews/templates', { id: value.id, name: name.trim(), body: body.trim() })
    : axios.post('/api/google-reviews/templates', { name: name.trim(), body: body.trim() }), {
    onSuccess: () => { toast.success(t('saved')); qc.invalidateQueries(QK); onClose() },
    onError: () => void toast.error(t('save_failed')),
  })
  return (
    <Modal open={!!value} onClose={onClose} title={value === 'new' ? t('t_new') : t('t_edit')} icon={BookmarkIcon} size="md"
      footer={<><Button variant="ghost" onClick={onClose}>{t('cancel')}</Button><Button loading={save.isLoading} disabled={!name.trim() || !body.trim()} onClick={() => save.mutate()}>{t('save')}</Button></>}>
      <div className="flex flex-col gap-4">
        <Field label={t('t_name')}><Input value={name} maxLength={80} dir="auto" placeholder={t('t_name_ph')} onChange={e => setName(e.target.value)} /></Field>
        <Field label={t('t_body')} hint={t('templates_sub')}><Textarea rows={6} value={body} maxLength={4000} showCount dir="auto" placeholder={t('t_body_ph')} onChange={e => setBody(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}
