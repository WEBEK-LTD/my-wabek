import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  PlusIcon, TrashIcon, ChevronUpIcon, ChevronDownIcon, StarIcon, Squares2X2Icon, RectangleStackIcon, CheckIcon, Bars3Icon,
} from '@heroicons/react/24/outline'
import { StarIcon as StarSolid } from '@heroicons/react/20/solid'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, Tooltip, cn, Floating } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import UpgradeWall from '@/components/UpgradeWall'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/deals/pipelines'
import dealMessages from '@/locales/dashboard/deals/deals'
import common from '@/locales/dashboard/common-a'
import { COMMON_CURRENCIES, moveInList } from '@/lib/crm/logic'
import { STAGE_COLORS, MAX_STAGES_PER_PIPELINE } from '@/lib/crm/types'
import { crmKeys, usePipelines, useCrmMeta, httpStatus, errCode, type PipelineWithStages } from '@/components/crm/hooks'
import { useCrmErrorText } from '@/components/crm/errors'

type DraftStage = { key: string; id?: string; name: string; color: string; probability: string; deal_count: number }

let keySeq = 0
const newKey = () => `n${++keySeq}`
const toDraft = (p: PipelineWithStages): DraftStage[] =>
  p.stages.map(s => ({ key: s.id, id: s.id, name: s.name, color: s.color, probability: String(s.probability), deal_count: s.deal_count || 0 }))

export default function PipelinesPage() {
  const { t, fmtNumber } = useT(messages)
  const { can } = usePermissions()
  const canEdit = can('crm', 'edit')
  const meta = useCrmMeta()
  const q = usePipelines({ counts: true })
  const pipelines = q.data || []
  const [selected, setSelected] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const current = pipelines.find(p => p.id === selected) || pipelines.find(p => p.is_default) || pipelines[0]

  const limits = meta.data?.limits
  const atLimit = !!limits && limits.maxPipelines >= 0 && pipelines.length >= limits.maxPipelines

  const gateErr = q.error || meta.error
  if (gateErr && errCode(gateErr) === 'crm_disabled') return <DashboardLayout title={t('title')}><UpgradeWall feature="allow_crm" /></DashboardLayout>
  const unavailable = gateErr && httpStatus(gateErr) === 503

  return (
    <DashboardLayout title={t('title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('description')}
          back={{ href: '/dashboard/crm/deals', label: t('back_to_deals') }}
          actions={canEdit && (
            <Tooltip content={t('limit_reached')} disabled={!atLimit}>
              <Button icon={PlusIcon} onClick={() => setCreating(true)} disabled={atLimit}>{t('new_pipeline')}</Button>
            </Tooltip>
          )} />

        {unavailable ? <Card><LoadError description={t('err_unavailable')} onRetry={() => q.refetch()} /></Card>
          : q.isError ? <Card><LoadError onRetry={() => q.refetch()} /></Card>
          : q.isLoading ? (
            <div className="grid gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
              <Card><Skeleton lines={3} /></Card><Card><Skeleton lines={6} /></Card>
            </div>
          ) : !current ? (
            <EmptyState variant="card" icon={RectangleStackIcon} title={t('empty_title')} description={t('empty_desc')} />
          ) : (
            <div className="grid items-start gap-5 lg:grid-cols-[280px_minmax(0,1fr)]">
              {/* Pipeline list */}
              <Card padding="none" as="aside" aria-label={t('pipelines')}>
                <div className="flex items-center justify-between gap-2 border-b border-line-soft px-4 py-3">
                  <h2 className="text-sm font-semibold text-ink">{t('pipelines')}</h2>
                  {limits && (
                    <span className="tabular text-xs text-muted">
                      {limits.maxPipelines < 0 ? t('usage_unlimited', { n: fmtNumber(pipelines.length) }) : t('usage', { n: fmtNumber(pipelines.length), max: fmtNumber(limits.maxPipelines) })}
                    </span>
                  )}
                </div>
                <ul className="flex gap-1 overflow-x-auto p-2 lg:flex-col lg:overflow-visible">
                  {pipelines.map(p => (
                    <li key={p.id} className="shrink-0">
                      <button type="button" onClick={() => setSelected(p.id)} aria-current={p.id === current.id ? 'true' : undefined}
                        className={cn('flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-start transition',
                          p.id === current.id ? 'bg-chip text-chip-ink' : 'text-body hover:bg-surface-2')}>
                        <span className="flex -space-x-1 rtl:space-x-reverse" aria-hidden="true">
                          {p.stages.slice(0, 4).map(s => <span key={s.id} className="h-3 w-3 rounded-full ring-2 ring-surface" style={{ backgroundColor: s.color }} />)}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-sm font-medium" dir="auto">{p.name}</span>
                        {p.is_default && <StarSolid className="h-4 w-4 shrink-0 text-warning" aria-label={t('default_badge')} />}
                      </button>
                    </li>
                  ))}
                </ul>
                {atLimit && canEdit && (
                  <div className="border-t border-line-soft px-4 py-3 text-xs text-muted">
                    {t('limit_reached')} <a href="/dashboard/billing" className="font-medium text-link hover:underline">{t('upgrade')}</a>
                  </div>
                )}
              </Card>

              <PipelineEditor key={current.id}
                pipeline={current} canEdit={canEdit} isOnly={pipelines.length <= 1} onDeleted={() => setSelected(null)} refreshCounts={q.refetch} refreshing={q.isFetching} />
            </div>
          )}
      </div>
      <CreatePipelineModal open={creating} onClose={() => setCreating(false)} onCreated={id => { setCreating(false); setSelected(id) }} />
    </DashboardLayout>
  )
}

/** The stages as they would be saved, to compare. */
const stageText = (list: DraftStage[]) => JSON.stringify(list.map(({ key, deal_count, ...r }) => r)) // eslint-disable-line @typescript-eslint/no-unused-vars

function PipelineEditor({ pipeline, canEdit, isOnly, onDeleted, refreshCounts, refreshing }: { pipeline: PipelineWithStages; canEdit: boolean; isOnly: boolean; onDeleted: () => void; refreshCounts: () => void; refreshing: boolean }) {
  const { t, fmtNumber } = useT(messages)
  const { t: td } = useT(dealMessages)
  const { t: tc } = useT(common)
  const errText = useCrmErrorText()
  const qc = useQueryClient()
  const [name, setName] = useState(pipeline.name)
  const [currency, setCurrency] = useState(pipeline.currency)
  const [stages, setStages] = useState<DraftStage[]>(toDraft(pipeline))
  /** The pipeline as the form got it last: what still equals it was not changed here. */
  const base = useRef(pipeline)
  const [moves, setMoves] = useState<Record<string, string>>({})
  const [removing, setRemoving] = useState<DraftStage | null>(null)
  const [removeTarget, setRemoveTarget] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [colorFor, setColorFor] = useState<string | null>(null)
  const [announce, setAnnounce] = useState('')
  const ro = !canEdit

  const original = useMemo(() => JSON.stringify({ n: pipeline.name, c: pipeline.currency, s: toDraft(pipeline).map(({ key, deal_count, ...r }) => r) }), [pipeline])
  const dirty = JSON.stringify({ n: name, c: currency, s: stages.map(({ key, deal_count, ...r }) => r) }) !== original
  const invalidStage = stages.find(s => !s.name.trim() || s.probability === '' || Number(s.probability) > 100)
  const totalDeals = pipeline.stages.reduce((n, s) => n + (s.deal_count || 0), 0)

  const fill = (p: PipelineWithStages) => { base.current = p; setName(p.name); setCurrency(p.currency); setStages(toDraft(p)); setMoves({}) }
  // Loaded again (deals moved, a teammate's change, "Make default"): unsaved changes stay, the numbers of deals are taken over.
  useEffect(() => {
    const old = base.current
    if (old === pipeline) return
    base.current = pipeline
    setName(v => (v === old.name ? pipeline.name : v))
    setCurrency(v => (v === old.currency ? pipeline.currency : v))
    const counts = new Map(pipeline.stages.map(s => [s.id, s.deal_count || 0]))
    setStages(list => (stageText(list) === stageText(toDraft(old)) ? toDraft(pipeline) : list.map(s => (s.id ? { ...s, deal_count: counts.get(s.id) ?? s.deal_count } : s))))
  }, [pipeline])

  const save = useMutation(() => axios.put(`/api/crm/pipelines/${pipeline.id}`, {
    name: name.trim(), currency,
    stages: stages.map(s => ({ ...(s.id ? { id: s.id } : {}), name: s.name.trim(), color: s.color, probability: Number(s.probability) })),
    stage_moves: moves,
  }).then(r => r.data.pipeline as PipelineWithStages), {
    // New stages get their ids: saving once more must not add them again.
    onSuccess: p => {
      const now = { ...pipeline, ...p, stages: p.stages.map(s => ({ ...s, deal_count: stages.find(x => x.id === s.id)?.deal_count ?? 0 })) }
      qc.setQueryData<PipelineWithStages[]>(crmKeys.pipelines(true), old => (old || []).map(x => (x.id === now.id ? now : x)))
      fill(now)
      qc.invalidateQueries(['crm'])
      toast.success(t('saved'))
    },
    onError: (e: unknown) => void toast.error(errText(e, t('save_failed'))),
  })
  const makeDefault = useMutation(() => axios.put(`/api/crm/pipelines/${pipeline.id}`, { is_default: true }), {
    onSuccess: () => { qc.invalidateQueries(['crm']); toast.success(t('default_set')) },
    onError: (e: unknown) => void toast.error(errText(e, t('save_failed'))),
  })
  const del = useMutation(() => axios.delete(`/api/crm/pipelines/${pipeline.id}`), {
    onSuccess: () => { setConfirmDelete(false); onDeleted(); qc.invalidateQueries(['crm']); toast.success(t('deleted')) },
    onError: (e: unknown) => void toast.error(errText(e, t('delete_failed'))),
  })

  const patch = (key: string, p: Partial<DraftStage>) => setStages(list => list.map(s => (s.key === key ? { ...s, ...p } : s)))
  const moveStage = (i: number, to: number, s: DraftStage) => {
    if (to < 0 || to >= stages.length) return
    setStages(list => moveInList(list, i, to))
    setAnnounce(t('stage_moved', { name: s.name, pos: to + 1, count: stages.length }))
  }
  const addStage = () => {
    const color = STAGE_COLORS[stages.length % STAGE_COLORS.length]
    const last = stages[stages.length - 1]
    setStages(list => [...list, { key: newKey(), name: '', color, probability: String(Math.min(100, (Number(last?.probability) || 0) + 10)), deal_count: 0 }])
  }
  /** Deals that need a place when this stage goes: its own and those of removed stages that move to it. */
  const dealsFor = (s: DraftStage) => (s.deal_count || 0) + Object.entries(moves).filter(([, to]) => to === s.id)
    .reduce((n, [from]) => n + (pipeline.stages.find(x => x.id === from)?.deal_count || 0), 0)
  const askRemove = (s: DraftStage) => {
    if (stages.length <= 1) { toast.error(t('min_stage')); return }
    // Also the deals of a stage removed before that were to come here.
    if (!s.id || !dealsFor(s)) { setStages(list => list.filter(x => x.key !== s.key)); return }
    const i = stages.findIndex(x => x.key === s.key)
    const fallback = stages.filter(x => x.key !== s.key && x.id)[Math.max(0, i - 1)] || stages.find(x => x.key !== s.key && x.id)
    setRemoveTarget(fallback?.id || '')
    setRemoving(s)
  }

  // Pointer drag to reorder stages (keyboard users: the up / down buttons).
  const listRef = useRef<HTMLOListElement>(null)
  const colorAnchors = useRef(new Map<string, HTMLDivElement>())
  const [dragKey, setDragKey] = useState<string | null>(null)
  const onHandleDown = (e: React.PointerEvent, key: string) => {
    if (ro) return
    e.preventDefault()
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    setDragKey(key)
  }
  const onHandleMove = (e: React.PointerEvent) => {
    if (!dragKey || !listRef.current) return
    const items = Array.from(listRef.current.querySelectorAll<HTMLElement>('[data-stage-key]'))
    const from = stages.findIndex(s => s.key === dragKey)
    let to = items.length - 1
    for (let i = 0; i < items.length; i++) { const r = items[i].getBoundingClientRect(); if (e.clientY < r.top + r.height / 2) { to = i; break } }
    if (to !== from && from >= 0) setStages(list => moveInList(list, from, to))
  }

  return (
    <Card padding="none">
      <div aria-live="polite" className="sr-only">{announce}</div>
      <div className="flex flex-col gap-4 border-b border-line-soft p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="me-auto text-base font-semibold text-ink">{t('settings')}</h2>
          {pipeline.is_default ? <Badge tone="warning" icon={StarSolid}>{t('default_badge')}</Badge>
            : canEdit && <Button size="sm" variant="ghost" icon={StarIcon} loading={makeDefault.isLoading} onClick={() => makeDefault.mutate()}>{t('make_default')}</Button>}
          <Button size="sm" variant="secondary" icon={Squares2X2Icon} href={`/dashboard/crm/deals?pipeline=${pipeline.id}`}>{t('open_board')}</Button>
        </div>
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_160px]">
          <Field label={t('pipeline_name')} required error={!name.trim() ? t('name_required') : undefined}>
            <Input value={name} maxLength={80} readOnly={ro} onChange={e => setName(e.target.value)} dir="auto" />
          </Field>
          <Field label={t('currency')} hint={t('currency_hint')}>
            <Select value={currency} disabled={ro} onChange={e => setCurrency(e.target.value)} options={Array.from(new Set([currency, ...COMMON_CURRENCIES])).map(c => ({ value: c, label: c }))} />
          </Field>
        </div>
      </div>

      <div className="p-5 sm:p-6">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-ink">{t('stages')} <span className="tabular font-normal text-muted">· {fmtNumber(stages.length)}</span></h3>
          <p className="hidden text-xs text-muted sm:block">{t('stages_hint')}</p>
        </div>
        <div className="mb-2 hidden grid-cols-[28px_minmax(0,1fr)_96px_auto] gap-3 px-2 text-[11.5px] font-medium uppercase tracking-wide text-muted sm:grid">
          <span /><span>{t('stage_name')}</span><span>{t('probability')}</span><span />
        </div>
        <ol ref={listRef} className="flex flex-col gap-2" onPointerMove={onHandleMove} onPointerUp={() => setDragKey(null)} onPointerCancel={() => setDragKey(null)}>
          {stages.map((s, i) => (
            <li key={s.key} data-stage-key={s.key}
              className={cn('grid grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-card border bg-surface px-2 py-2 transition sm:grid-cols-[28px_minmax(0,1fr)_96px_auto]',
                dragKey === s.key ? 'border-brand-teal shadow-dropdown' : 'border-line-soft')}>
              <button type="button" aria-label={t('drag_handle', { name: s.name || t('stage_n', { n: i + 1 }) })} disabled={ro}
                onPointerDown={e => onHandleDown(e, s.key)}
                className="flex h-9 w-7 cursor-grab touch-none items-center justify-center rounded-lg text-muted hover:bg-surface-3 active:cursor-grabbing disabled:cursor-default disabled:opacity-40">
                <Bars3Icon className="h-4 w-4" aria-hidden="true" />
              </button>
              <div className="flex min-w-0 items-center gap-2">
                <div className="relative" ref={el => { if (el) colorAnchors.current.set(s.key, el); else colorAnchors.current.delete(s.key) }}>
                  <button type="button" disabled={ro} aria-label={t('choose_color', { name: s.name || t('stage_n', { n: i + 1 }) })} aria-expanded={colorFor === s.key}
                    onClick={() => setColorFor(c => (c === s.key ? null : s.key))}
                    className="flex h-9 w-9 items-center justify-center rounded-xl border border-line hover:border-line-strong disabled:cursor-default">
                    <span className="h-4 w-4 rounded-full" style={{ backgroundColor: s.color }} />
                  </button>
                  {colorFor === s.key && (
                    <Floating open anchor={{ current: colorAnchors.current.get(s.key) || null }} gap={6} role="listbox" aria-label={t('color')} className="grid w-[188px] grid-cols-6 gap-1.5 rounded-card border border-line bg-surface p-2.5 shadow-dropdown"
                      onKeyDown={e => { if (e.key === 'Escape') setColorFor(null) }}>
                      {STAGE_COLORS.map(c => (
                        <button key={c} type="button" role="option" aria-selected={s.color === c} aria-label={c} onClick={() => { patch(s.key, { color: c }); setColorFor(null) }}
                          className="flex h-6 w-6 items-center justify-center rounded-full ring-offset-2 ring-offset-surface hover:ring-2 hover:ring-line-strong focus-visible:ring-2 focus-visible:ring-brand-teal"
                          style={{ backgroundColor: c }}>
                          {s.color === c && <CheckIcon className="h-3.5 w-3.5 text-white" aria-hidden="true" />}
                        </button>
                      ))}
                    </Floating>
                  )}
                </div>
                <Input size="sm" value={s.name} maxLength={60} readOnly={ro} placeholder={t('stage_name_ph')} aria-label={t('stage_name')}
                  onChange={e => patch(s.key, { name: e.target.value })} invalid={!s.name.trim()} dir="auto" wrapperClassName="min-w-0 flex-1" />
              </div>
              <div className="col-span-2 col-start-2 flex items-center gap-2 sm:col-span-1 sm:col-start-auto sm:block">
                <span className="text-xs text-muted sm:hidden">{t('probability')}</span>
                <Input size="sm" value={s.probability} inputMode="numeric" readOnly={ro} aria-label={t('probability_of', { name: s.name || t('stage_n', { n: i + 1 }) })}
                  onChange={e => patch(s.key, { probability: e.target.value.replace(/\D/g, '').slice(0, 3) })} invalid={s.probability === '' || Number(s.probability) > 100}
                  endAdornment={<span className="text-xs text-muted">%</span>} className="tabular" wrapperClassName="w-24" />
              </div>
              <div className="col-start-3 row-start-1 flex items-center justify-end gap-0.5 sm:col-start-auto sm:row-start-auto">
                {s.deal_count > 0 && <span className="tabular me-1 hidden whitespace-nowrap text-[11px] text-muted xl:inline">{t('stage_deals', { n: fmtNumber(s.deal_count) })}</span>}
                {canEdit && <>
                  <Button size="icon-sm" variant="ghost" icon={ChevronUpIcon} aria-label={t('move_up', { name: s.name || t('stage_n', { n: i + 1 }) })} disabled={i === 0} onClick={() => moveStage(i, i - 1, s)} className="hidden sm:inline-flex" />
                  <Button size="icon-sm" variant="ghost" icon={ChevronDownIcon} aria-label={t('move_down', { name: s.name || t('stage_n', { n: i + 1 }) })} disabled={i === stages.length - 1} onClick={() => moveStage(i, i + 1, s)} className="hidden sm:inline-flex" />
                  <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={t('remove_stage', { name: s.name || t('stage_n', { n: i + 1 }) })} onClick={() => askRemove(s)} className="hover:text-danger" />
                </>}
              </div>
            </li>
          ))}
        </ol>
        {canEdit && (
          <Button variant="secondary" size="sm" icon={PlusIcon} className="mt-3" disabled={stages.length >= MAX_STAGES_PER_PIPELINE} onClick={addStage}>
            {stages.length >= MAX_STAGES_PER_PIPELINE ? t('max_stages', { n: MAX_STAGES_PER_PIPELINE }) : t('add_stage')}
          </Button>
        )}

        {/* Preview */}
        <div className="mt-6">
          <p className="mb-2 text-xs font-medium text-muted">{t('preview')}</p>
          <div className="flex h-3 overflow-hidden rounded-full bg-surface-3" aria-hidden="true">
            {stages.map(s => <span key={s.key} className="h-full flex-1 border-e-2 border-surface last:border-e-0" style={{ backgroundColor: s.color }} />)}
          </div>
          <div className="mt-1.5 flex text-[11px] text-muted" aria-hidden="true">
            {stages.map(s => <span key={s.key} className="flex-1 truncate px-0.5 text-center" dir="auto">{s.name || '—'}</span>)}
          </div>
        </div>
      </div>

      {canEdit && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line-soft px-5 py-4 sm:px-6">
          <Button variant="ghost" size="sm" icon={TrashIcon} className="text-danger hover:bg-danger-bg hover:text-danger" disabled={isOnly}
            title={isOnly ? t('last_pipeline') : undefined} onClick={() => { setConfirmDelete(true); refreshCounts() }}>{t('delete_pipeline')}</Button>
          <span className="ms-auto text-xs font-medium text-warning">{dirty ? t('unsaved') : ''}</span>
          {dirty && <Button size="sm" variant="secondary" onClick={() => fill(pipeline)}>{t('discard')}</Button>}
          <Button size="sm" disabled={!dirty || !!invalidStage || !name.trim()} loading={save.isLoading} onClick={() => save.mutate()}>{t('save_changes')}</Button>
        </div>
      )}

      <Modal open={!!removing} onClose={() => setRemoving(null)} size="sm" icon={TrashIcon} sheetOnMobile={false}
        title={t('remove_stage_title', { name: removing?.name || '' })}
        description={t('remove_stage_desc', { n: fmtNumber(removing ? dealsFor(removing) : 0) })}
        footer={<>
          <Button variant="secondary" onClick={() => setRemoving(null)}>{tc('cancel')}</Button>
          <Button variant="danger" disabled={!removeTarget} onClick={() => {
            if (!removing) return
            if (removing.id) setMoves(m => ({ ...Object.fromEntries(Object.entries(m).map(([from, to]) => [from, to === removing.id ? removeTarget : to])), [removing.id as string]: removeTarget }))
            setStages(list => list.filter(x => x.key !== removing.key)); setRemoving(null)
          }}>{t('remove')}</Button>
        </>}>
        <Field label={t('move_deals_to')}>
          <Select value={removeTarget} onChange={e => setRemoveTarget(e.target.value)}
            options={stages.filter(x => x.key !== removing?.key && x.id).map(x => ({ value: x.id as string, label: x.name }))} />
        </Field>
        <p className="mt-3 text-xs text-muted">{t('remove_applies_on_save')}</p>
      </Modal>
      <ConfirmDialog destructive open={confirmDelete && !pipeline.hidden_deals} onClose={() => setConfirmDelete(false)} loading={del.isLoading || refreshing} onConfirm={() => del.mutate()}
        title={t('delete_pipeline_title', { name: pipeline.name })}
        description={!totalDeals ? t('delete_pipeline_desc_empty') : pipeline.bin_days ? t('delete_pipeline_desc_bin', { n: fmtNumber(totalDeals), days: fmtNumber(pipeline.bin_days) }) : t('delete_pipeline_desc', { n: fmtNumber(totalDeals) })}
        confirmLabel={tc('delete')} />
      <Modal open={confirmDelete && !!pipeline.hidden_deals} onClose={() => setConfirmDelete(false)} size="sm" sheetOnMobile={false}
        title={t('delete_pipeline')} description={td('err_hidden_deals', { n: fmtNumber(pipeline.hidden_deals || 0) })}
        footer={<Button variant="secondary" onClick={() => setConfirmDelete(false)}>{tc('close')}</Button>} />
    </Card>
  )
}

function CreatePipelineModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useCrmErrorText()
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [currency, setCurrency] = useState('USD')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { if (open) { setName(''); setError(null) } }, [open])
  const create = useMutation(() => axios.post('/api/crm/pipelines', { name: name.trim(), currency }).then(r => r.data.pipeline as PipelineWithStages), {
    onSuccess: p => { qc.invalidateQueries(['crm']); toast.success(t('created')); onCreated(p.id) },
    onError: (e: unknown) => setError(errText(e, t('save_failed'))),
  })
  return (
    <Modal open={open} onClose={onClose} title={t('new_pipeline')} description={t('new_pipeline_desc')} icon={RectangleStackIcon}
      footer={<>
        <Button variant="secondary" onClick={onClose} disabled={create.isLoading}>{tc('cancel')}</Button>
        <Button type="submit" form="crm-pipeline-form" loading={create.isLoading} disabled={!name.trim()}>{t('create')}</Button>
      </>}>
      <form id="crm-pipeline-form" className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); if (name.trim()) create.mutate() }}>
        {error && <p role="alert" className="rounded-xl bg-danger-bg px-3.5 py-2.5 text-sm text-danger">{error}</p>}
        <Field label={t('pipeline_name')} required>
          <Input value={name} maxLength={80} autoFocus placeholder={t('pipeline_name_ph')} onChange={e => setName(e.target.value)} dir="auto" />
        </Field>
        <Field label={t('currency')}>
          <Select value={currency} onChange={e => setCurrency(e.target.value)} options={COMMON_CURRENCIES.map(c => ({ value: c, label: c }))} />
        </Field>
      </form>
    </Modal>
  )
}
