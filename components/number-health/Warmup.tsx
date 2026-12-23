import { useMemo, useState } from 'react'
import { useMutation } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { FireIcon, PauseIcon, PlayIcon, ForwardIcon, PencilSquareIcon, TrashIcon, CloudIcon, DevicePhoneMobileIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, ConfirmDialog, Field, Input, Modal, NumberInput, ProgressBar, Select, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/number-health/health'
import common from '@/locales/dashboard/number-health/common'
import { dayKeyInTz } from '@/lib/tz-dates'
import { schedule, validateWarmup, WARMUP_DEFAULTS, type WarmupCurve } from '@/lib/number-health/warmup'

export interface WarmupRow {
  id: string; instance_id: string; start_date: string; days: number; start_cap: number; target_cap: number; curve: WarmupCurve
  status: 'active' | 'paused' | 'skipped' | 'completed'; today: { cap: number | null; day: number }; sent_today: number; schedule: number[]
}
interface NumberLite { id: string; name: string | null; phone_number: string | null; type: 'cloud_api' | 'wa_web'; warmup: WarmupRow | null }

const STATUS_TONE = { active: 'success', paused: 'warning', skipped: 'neutral', completed: 'brand' } as const

function CapBars({ caps, today, ariaLabel }: { caps: number[]; today?: number; ariaLabel: string }) {
  const max = Math.max(1, ...caps)
  return (
    <div className="flex h-24 items-end gap-[3px]" role="img" aria-label={ariaLabel}>
      {caps.map((c, i) => (
        <div key={i} className="flex h-full flex-1 flex-col items-center justify-end" title={String(c)}>
          <div className={cn('w-full rounded-t-[4px] transition-all', today === i + 1 ? 'bg-brand-gradient' : today && i + 1 < today ? 'bg-brand-teal/60' : 'bg-surface-3')} style={{ height: `${Math.max(6, (c / max) * 100)}%` }} />
        </div>
      ))}
    </div>
  )
}

export function WarmupForm({ open, onClose, number, initial, timezone, onSaved }: {
  open: boolean; onClose: () => void; number: NumberLite | null; initial?: WarmupRow | null; /** The account's: its day starts the plan. */ timezone?: string; onSaved: () => void
}) {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  // A finished plan starts again today; the others keep their date.
  const [startsOn] = useState(() => (initial && initial.status !== 'completed' ? initial.start_date : dayKeyInTz(new Date(), timezone)))
  const [f, setF] = useState(() => ({
    days: initial?.days ?? WARMUP_DEFAULTS.days, start_cap: initial?.start_cap ?? WARMUP_DEFAULTS.start_cap,
    target_cap: initial?.target_cap ?? WARMUP_DEFAULTS.target_cap, curve: initial?.curve ?? WARMUP_DEFAULTS.curve,
    start_date: startsOn,
  }))
  const invalid = validateWarmup({ ...f, status: 'active' } as never)
  const caps = useMemo(() => (invalid ? [] : schedule(f)), [f, invalid])
  const save = useMutation(() => axios.post('/api/number-health/warmup', { instance_id: number?.id, ...f, start_date: f.start_date === startsOn ? undefined : f.start_date }), {
    onSuccess: () => { toast.success(t('wu_saved')); onSaved(); onClose() },
    onError: (e: unknown) => {
      const d = (e as { response?: { data?: { code?: string; limit?: number } } })?.response?.data
      toast.error(d?.code === 'plan_limit' ? t('wu_plan_limit', { n: d.limit ?? 0 }) : d?.code === 'invalid' ? t('wu_invalid') : tc('save_failed'))
    },
  })
  const num = (k: 'days' | 'start_cap' | 'target_cap') => (n: number) => setF(s => ({ ...s, [k]: Math.round(n) }))
  return (
    <Modal open={open} onClose={onClose} title={t('wu_form_title')} icon={FireIcon} size="lg"
      description={number ? t('wu_form_desc', { number: number.name || number.phone_number || '' }) : undefined}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button loading={save.isLoading} disabled={!!invalid} onClick={() => save.mutate()}>{t('wu_save')}</Button></>}>
      <div className="flex flex-col gap-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('wu_days')}><NumberInput min={3} max={60} value={f.days} onChange={num('days')} /></Field>
          <Field label={t('wu_start_date')}><Input type="date" value={f.start_date} onChange={e => setF(s => ({ ...s, start_date: e.target.value }))} dir="ltr" /></Field>
          <Field label={t('wu_start_cap')} hint={t('wu_cap_hint')}><NumberInput min={1} max={100_000} value={f.start_cap} onChange={num('start_cap')} /></Field>
          <Field label={t('wu_target_cap')}><NumberInput min={1} max={1_000_000} value={f.target_cap} onChange={num('target_cap')} /></Field>
          <Field label={t('wu_curve')}>
            <Select value={f.curve} onChange={e => setF(s => ({ ...s, curve: e.target.value as WarmupCurve }))}
              options={[{ value: 'exponential', label: t('wu_curve_exponential') }, { value: 'linear', label: t('wu_curve_linear') }]} />
          </Field>
        </div>
        {invalid ? (
          <p className="rounded-xl bg-warning-bg px-3 py-2 text-sm text-warning">{t('wu_invalid')}</p>
        ) : (
          <div className="rounded-card border border-line bg-surface-2 p-4">
            <div className="mb-3 flex items-center justify-between text-xs text-muted">
              <span className="font-semibold text-ink">{t('wu_preview')}</span>
              <span className="tabular" dir="ltr">{fmtNumber(caps[0])} → {fmtNumber(caps[caps.length - 1])}</span>
            </div>
            <CapBars caps={caps} ariaLabel={t('wu_preview')} />
            <div className="mt-1.5 flex justify-between text-2xs text-muted"><span>{t('wu_day_label', { d: 1 })}</span><span>{t('wu_day_label', { d: f.days })}</span></div>
          </div>
        )}
      </div>
    </Modal>
  )
}

export function WarmupPanel({ numbers, timezone, canEdit, onChanged }: { numbers: NumberLite[]; timezone?: string; canEdit: boolean; onChanged: () => void }) {
  const { t, fmtNumber, fmtDate } = useT(messages)
  const { t: tc } = useT(common)
  const [editing, setEditing] = useState<NumberLite | null>(null)
  const [skip, setSkip] = useState<NumberLite | null>(null)
  const [del, setDel] = useState<NumberLite | null>(null)
  const act = useMutation((p: { id: string; action: string }) => axios.patch('/api/number-health/warmup', { instance_id: p.id, action: p.action, confirm: p.action === 'skip' }), {
    onSuccess: (_d, v) => { toast.success(v.action === 'skip' ? t('wu_skipped_toast') : t('wu_updated')); setSkip(null); onChanged() },
    onError: (e: unknown) => {
      const d = (e as { response?: { data?: { code?: string; limit?: number } } })?.response?.data
      toast.error(d?.code === 'plan_limit' ? t('wu_plan_limit', { n: d.limit ?? 0 }) : tc('save_failed'))
    },
  })
  const remove = useMutation((id: string) => axios.delete(`/api/number-health/warmup?instance_id=${encodeURIComponent(id)}`), {
    onSuccess: () => { toast.success(t('wu_deleted')); setDel(null); onChanged() },
    onError: () => { toast.error(tc('save_failed')) },
  })

  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-3xl text-sm text-muted">{t('wu_intro')}</p>
      <div className="grid gap-4 lg:grid-cols-2">
        {numbers.map(n => {
          const w = n.warmup
          const web = n.type === 'wa_web'
          const Icon = web ? DevicePhoneMobileIcon : CloudIcon
          return (
            <Card key={n.id} as="article" className="flex flex-col gap-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink"><Icon className="h-5 w-5" aria-hidden="true" /></span>
                  <div className="min-w-0">
                    <h3 className="truncate font-semibold text-ink" dir="auto">{n.name || n.phone_number}</h3>
                    {n.name && n.phone_number && <p dir="ltr" className="tabular text-xs text-muted text-start">{n.phone_number}</p>}
                  </div>
                </div>
                {w ? <Badge tone={STATUS_TONE[w.status]}>{t(`wu_status_${w.status}` as never)}</Badge> : <Badge tone="neutral">{t('wu_none')}</Badge>}
              </div>

              {w ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <ProgressBar size="sm" label={w.today.day < 1 ? t('wu_not_started', { date: fmtDate(w.start_date) }) : t('wu_day', { day: Math.min(w.today.day, w.days), days: w.days })}
                      value={Math.min(w.days, Math.max(0, w.today.day))} max={w.days} tone="gradient" />
                    {w.status === 'active' && w.today.cap !== null && (
                      <ProgressBar size="sm" label={t('wu_sent_today')} value={Math.min(w.sent_today, w.today.cap)} max={w.today.cap}
                        tone={w.sent_today >= w.today.cap ? 'warning' : 'brand'}
                        valueText={t('usage_of', { n: fmtNumber(w.sent_today), limit: fmtNumber(w.today.cap) })} />
                    )}
                  </div>
                  {w.status === 'active' && w.today.cap !== null && (
                    <p className={cn('text-sm', w.sent_today >= w.today.cap ? 'text-warning' : 'text-muted')}>
                      {w.sent_today >= w.today.cap ? t('wu_reached') : t('wu_left', { n: fmtNumber(w.today.cap - w.sent_today) })}
                    </p>
                  )}
                  <CapBars caps={w.schedule} today={w.status === 'active' ? w.today.day : undefined} ariaLabel={t('wu_preview')} />
                  {canEdit && (
                    <div className="flex flex-wrap gap-2 border-t border-line-soft pt-4">
                      {w.status === 'active' && <Button size="sm" variant="secondary" icon={PauseIcon} onClick={() => act.mutate({ id: n.id, action: 'pause' })}>{t('wu_pause')}</Button>}
                      {(w.status === 'paused' || w.status === 'skipped') && <Button size="sm" variant="secondary" icon={PlayIcon} onClick={() => act.mutate({ id: n.id, action: 'resume' })}>{t('wu_resume')}</Button>}
                      <Button size="sm" variant="ghost" icon={PencilSquareIcon} onClick={() => setEditing(n)}>{tc('edit')}</Button>
                      {(w.status === 'active' || w.status === 'paused') && <Button size="sm" variant="ghost" icon={ForwardIcon} onClick={() => setSkip(n)}>{t('wu_skip')}</Button>}
                      <Button size="sm" variant="ghost" icon={TrashIcon} className="ms-auto text-danger" onClick={() => setDel(n)}>{tc('delete')}</Button>
                    </div>
                  )}
                </>
              ) : canEdit ? (
                <Button variant="secondary" icon={FireIcon} onClick={() => setEditing(n)} className="self-start">{t('wu_start')}</Button>
              ) : null}
            </Card>
          )
        })}
      </div>
      {editing && <WarmupForm open onClose={() => setEditing(null)} number={editing} initial={editing.warmup} timezone={timezone} onSaved={onChanged} />}
      <ConfirmDialog destructive open={!!skip} onClose={() => setSkip(null)} onConfirm={() => { if (skip) act.mutate({ id: skip.id, action: 'skip' }) }}
        title={t('wu_skip_title')} description={t('wu_skip_desc')} confirmLabel={t('wu_skip_confirm')} cancelLabel={tc('cancel')} loading={act.isLoading} />
      <ConfirmDialog destructive open={!!del} onClose={() => setDel(null)} onConfirm={() => { if (del) remove.mutate(del.id) }}
        title={t('wu_delete_title')} description={t('wu_delete_desc')} confirmLabel={tc('delete')} cancelLabel={tc('cancel')} loading={remove.isLoading} />
    </div>
  )
}
