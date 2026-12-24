import React, { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowLeftIcon, ArrowRightIcon, ArrowsPointingInIcon, ArrowsPointingOutIcon, ArrowsUpDownIcon, ChevronDownIcon, ChevronUpIcon, Cog6ToothIcon,
  EllipsisHorizontalIcon, EyeIcon, LockClosedIcon, PencilSquareIcon, PlusIcon, Squares2X2Icon, TrashIcon, UserGroupIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, CardHeader, Checkbox, ConfirmDialog, Dropdown, EmptyState, Field, Input, Modal, PageHeader, ProgressBar, Select, Skeleton, Switch, Tabs, cn } from '@/components/ui'
import { ErrorCard, FilterSelect, SectionNote, errorCode, useFilterNames, useSourceLabel } from '@/components/reports/shared'
import { ROW_PX, ROWS, SPAN, WidgetBody } from '@/components/reports/WidgetView'
import { useT } from '@/lib/i18n-local'
import { useLeaveGuard } from '@/hooks/useLeaveGuard'
import messages from '@/locales/dashboard/reports/dashboards'
import common from '@/locales/dashboard/reports/common'
import { DASHBOARD_ROLES, FILTER_KEYS, MAX_WIDGETS, METRICS, WIDTHS, defaultPipeline, defaultSize, filtersFor, fitFilters, metricDef, moveItem, type MetricKey, type Viz, type Widget } from '@/lib/reports/core/widgets'
import type { WidgetResult } from '@/lib/reports/widget-data'

interface Dash { id: string; name: string; description: string | null; visibility: 'private' | 'team'; default_roles: string[]; widgets: Widget[]; mine: boolean; can_edit: boolean }
interface ListResp { dashboards: Dash[]; default_id: string | null; role: string; limits: { max: number; used: number }; others_private: { id: string; name: string; creator: string | null; created_at: string }[]; advanced: boolean; can_manage_roles: boolean }
interface Opts { pipelines: { id: string; name: string; is_default: boolean }[]; members: { id: string; name: string }[]; sources: string[] }

const PRESETS = ['7d', '30d', '90d', 'mtd', 'last_month', 'qtd', 'ytd', '12m'] as const

/* ── Widget editor (catalog) ──────────────────────────────────────────────── */

function WidgetModal({ open, onClose, initial, onSave, advanced, opts }: {
  open: boolean; onClose: () => void; initial: Widget | null; onSave: (w: Widget) => void; advanced: boolean; opts?: Opts
}) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const sourceLabel = useSourceLabel()
  const filterNames = useFilterNames()
  const blank = (m: MetricKey): Widget => { const def = metricDef(m)!; const viz = def.viz[0] as Viz; return { id: '', metric: m, viz, ...defaultSize(viz), title: null, filters: { range: '30d', compare: viz === 'kpi', pipeline_id: null, owner_id: null, source: null } } }
  const [w, setW] = useState<Widget>(initial || blank('revenue'))
  useEffect(() => { if (open) setW(initial || blank('revenue')) }, [open, initial]) // eslint-disable-line react-hooks/exhaustive-deps
  const def = metricDef(w.metric)!
  const can = filtersFor(w.metric, advanced)
  const never = FILTER_KEYS.filter(k => !def.filters.includes(k))
  const groups = Array.from(new Set(METRICS.map(m => m.group)))
  const pickMetric = (m: MetricKey) => {
    const d = metricDef(m)!
    const viz = (d.viz as Viz[]).includes(w.viz) ? w.viz : (d.viz[0] as Viz)
    setW(s => ({ ...s, metric: m, viz, ...(viz !== s.viz ? defaultSize(viz) : {}) }))
  }
  const setF = (p: Partial<Widget['filters']>) => setW(s => ({ ...s, filters: { ...s.filters, ...p } }))
  return (
    <Modal open={open} onClose={onClose} size="lg" icon={Squares2X2Icon} title={initial ? t('w_edit_title') : t('w_add_title')}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button onClick={() => onSave({ ...w, filters: fitFilters(w.metric, w.filters, advanced) })} icon={initial ? undefined : PlusIcon}>{initial ? t('w_save') : t('w_add')}</Button></>}>
      <div className="flex flex-col gap-5">
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-ink">{t('w_metric')}</legend>
          <div className="flex max-h-[40vh] flex-col gap-4 overflow-y-auto pe-1">
            {groups.map(g => (
              <div key={g}>
                <p className="eyebrow mb-2">{t(`g_${g}` as 'g_sales')}</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {METRICS.filter(m => m.group === g).map(m => {
                    const locked = m.tier === 'advanced' && !advanced
                    const on = w.metric === m.key
                    return (
                      <button key={m.key} type="button" disabled={locked} onClick={() => pickMetric(m.key)} aria-pressed={on}
                        className={cn('flex items-start gap-2 rounded-xl border px-3 py-2.5 text-start transition', on ? 'border-brand-teal bg-chip' : 'border-line bg-surface hover:bg-surface-2', locked && 'cursor-not-allowed opacity-60')}>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium text-ink">{t(`m_${m.key}` as 'm_revenue')}</span>
                          <span className="block text-xs text-muted">{t(`md_${m.key}` as 'md_revenue')}</span>
                        </span>
                        {locked && <LockClosedIcon className="mt-0.5 h-4 w-4 shrink-0 text-muted" aria-label={tc('advanced_only')} />}
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('w_viz')}>
            <Select value={w.viz} onChange={e => { const v = e.target.value as Viz; setW(s => ({ ...s, viz: v, ...defaultSize(v) })) }}
              options={(def.viz as Viz[]).map(v => ({ value: v, label: t(`v_${v}` as 'v_kpi') }))} />
          </Field>
          <Field label={t('w_custom_title')}><Input value={w.title || ''} maxLength={80} placeholder={t(`m_${w.metric}` as 'm_revenue')} onChange={e => setW(s => ({ ...s, title: e.target.value || null }))} /></Field>
          {def.period !== 'now' && (
            <Field label={t('w_range')}>
              <Select value={w.filters.range} onChange={e => setF({ range: e.target.value as Widget['filters']['range'] })} options={PRESETS.map(p => ({ value: p, label: tc(`preset_${p}`) }))} />
            </Field>
          )}
          {opts && can.includes('pipeline_id') && (
            <FilterSelect label={t('w_pipeline')} all={tc(w.metric === 'stage_funnel' ? 'default_pipeline' : 'all_pipelines')} gone={tc('deleted_pipeline')} items={opts.pipelines}
              value={w.filters.pipeline_id || ''} onChange={v => setF({ pipeline_id: v || null })} />
          )}
          {opts && can.includes('owner_id') && (
            <FilterSelect label={t('w_owner')} all={tc('all_owners')} gone={tc('former_member')} items={opts.members}
              value={w.filters.owner_id || ''} onChange={v => setF({ owner_id: v || null })} />
          )}
          {opts && can.includes('source') && (
            <FilterSelect label={t('w_source')} all={tc('all_sources')} gone={sourceLabel(w.filters.source || '')} items={opts.sources.map(s => ({ id: s, name: sourceLabel(s) }))}
              value={w.filters.source || ''} onChange={v => setF({ source: v || null })} />
          )}
        </div>
        {(def.period === 'now' || never.length > 0) && (
          <p className="text-xs text-muted">{[def.period === 'now' && t('w_now_hint'), never.length > 0 && `${tc('not_filtered', { filters: filterNames(never) })}.`].filter(Boolean).join(' ')}</p>
        )}
        {def.period === 'compare' && <Checkbox checked={w.filters.compare} onChange={e => setF({ compare: e.target.checked })} label={t('w_compare')} />}
      </div>
    </Modal>
  )
}

/* ── Dashboard settings ───────────────────────────────────────────────────── */

function DashModal({ open, onClose, dash, canRoles, onSaved }: { open: boolean; onClose: () => void; dash: Dash | null; canRoles: boolean; onSaved: (d: Dash) => void }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const [f, setF] = useState({ name: '', description: '', visibility: 'private' as 'private' | 'team', default_roles: [] as string[], template: 'starter' })
  useEffect(() => { if (open) setF({ name: dash?.name || '', description: dash?.description || '', visibility: dash?.visibility || 'private', default_roles: dash?.default_roles || [], template: 'starter' }) }, [open, dash])
  const save = useMutation(() => dash
    ? axios.put(`/api/reports/dashboards/${dash.id}`, { name: f.name, description: f.description, visibility: f.visibility, ...(canRoles ? { default_roles: f.visibility === 'team' ? f.default_roles : [] } : {}) })
    : axios.post('/api/reports/dashboards', { name: f.name, description: f.description, visibility: f.visibility, template: f.template, ...(canRoles && f.visibility === 'team' ? { default_roles: f.default_roles } : {}) }), {
    onSuccess: r => { toast.success(dash ? tc('saved') : t('created')); onSaved(r.data.dashboard); onClose() },
    onError: (e: unknown) => void toast.error(errorCode(e) === 'plan_limit' ? t('limit_reached') : tc('save_failed')),
  })
  return (
    <Modal open={open} onClose={onClose} icon={dash ? Cog6ToothIcon : PlusIcon} title={dash ? t('settings') : t('new')}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button type="submit" form="dash-form" loading={save.isLoading} disabled={!f.name.trim()}>{tc('save')}</Button></>}>
      <form id="dash-form" className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); save.mutate() }}>
        <Field label={t('f_name')} required><Input value={f.name} maxLength={80} onChange={e => setF(s => ({ ...s, name: e.target.value }))} autoFocus /></Field>
        <Field label={t('f_description')}><Input value={f.description} maxLength={300} onChange={e => setF(s => ({ ...s, description: e.target.value }))} /></Field>
        {!dash && (
          <Field label={t('f_template')}>
            <Tabs variant="segmented" size="sm" fullWidth value={f.template} onChange={v => setF(s => ({ ...s, template: v }))} aria-label={t('f_template')}
              tabs={[{ id: 'starter', label: t('f_tpl_starter') }, { id: 'blank', label: t('f_tpl_blank') }]} />
          </Field>
        )}
        <Field label={t('f_visibility')} hint={dash && !dash.mine ? t('f_vis_only_creator') : undefined}>
          <Select value={f.visibility} onChange={e => setF(s => ({ ...s, visibility: e.target.value as 'private' | 'team' }))}
            options={[...(!dash || dash.mine ? [{ value: 'private', label: t('f_vis_private') }] : []), { value: 'team', label: t('f_vis_team') }]} />
        </Field>
        {canRoles && f.visibility === 'team' && (
          <fieldset>
            <legend className="mb-1 text-sm font-medium text-ink">{t('f_roles')}</legend>
            <p className="mb-2 text-xs text-muted">{t('f_roles_hint')}</p>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {DASHBOARD_ROLES.map(r => (
                <Checkbox key={r} label={tc(`role_${r}`)} checked={f.default_roles.includes(r)}
                  onChange={e => setF(s => ({ ...s, default_roles: e.target.checked ? [...s.default_roles, r] : s.default_roles.filter(x => x !== r) }))} />
              ))}
            </div>
          </fieldset>
        )}
      </form>
    </Modal>
  )
}

/* ── Page ─────────────────────────────────────────────────────────────────── */

export default function DashboardsPage() {
  const { t, fmtNumber, fmtDate } = useT(messages)
  const { t: tc } = useT(common)
  const sourceLabel = useSourceLabel()
  const qc = useQueryClient()
  const { can } = usePermissions()
  const canWrite = can('reports', 'edit')
  const list = useQuery<ListResp>('report-dashboards', () => axios.get('/api/reports/dashboards').then(r => r.data), {
    retry: (n, e) => n < 1 && ![401, 403, 503].includes(Number((e as { response?: { status?: number } })?.response?.status)),
  })
  const opts = useQuery<{ report: { options: Opts } }>('report-options', () => axios.get('/api/reports/sales', { params: { preset: '90d', compare: 'none' } }).then(r => r.data), { enabled: !!list.data, staleTime: 300000 })
  const [selected, setSelected] = useState<string | null>(null)
  const dashboards = list.data?.dashboards || []
  const current = dashboards.find(d => d.id === selected) || dashboards.find(d => d.id === list.data?.default_id) || dashboards[0] || null
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<Widget[] | null>(null)
  const [widgetModal, setWidgetModal] = useState<{ open: boolean; index: number | null }>({ open: false, index: null })
  const [dashModal, setDashModal] = useState<{ open: boolean; dash: Dash | null }>({ open: false, dash: null })
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; name: string } | null>(null)
  const [dragIndex, setDragIndex] = useState<number | null>(null)
  useEffect(() => { setEditing(false); setDraft(null) }, [current?.id])

  const widgets = editing && draft ? draft : current?.widgets || []
  const advanced = !!list.data?.advanced
  const dataKey = JSON.stringify(widgets.map(w => [w.id, w.metric, w.viz, w.filters]))
  const data = useQuery<{ results: Record<string, WidgetResult> }>(['report-widgets', dataKey], () => axios.post('/api/reports/dashboards/data', { widgets }).then(r => r.data), {
    enabled: widgets.length > 0, keepPreviousData: true, staleTime: 60000,
  })

  const saveLayout = useMutation(() => axios.put(`/api/reports/dashboards/${current!.id}`, { widgets: draft }), {
    onSuccess: () => { qc.invalidateQueries('report-dashboards'); setEditing(false); setDraft(null); toast.success(t('layout_saved')) },
    onError: () => void toast.error(tc('save_failed')),
  })
  const remove = useMutation((id: string) => axios.delete(`/api/reports/dashboards/${id}`), {
    onSuccess: (_, id) => { qc.invalidateQueries('report-dashboards'); if (id === current?.id) setSelected(null); setConfirmDelete(null); toast.success(t('deleted')) },
    onError: () => void toast.error(tc('action_failed')),
  })

  const edit = (fn: (ws: Widget[]) => Widget[]) => setDraft(d => fn(d || current?.widgets || []))
  const resize = (i: number, dw: number, dh: number) => edit(ws => ws.map((w, j) => {
    if (j !== i) return w
    const wi = WIDTHS.indexOf(w.w as typeof WIDTHS[number])
    const nw = WIDTHS[Math.max(0, Math.min(WIDTHS.length - 1, wi + dw))]
    return { ...w, w: nw, h: Math.max(1, Math.min(4, w.h + dh)) }
  }))
  const saveWidget = (w: Widget) => {
    edit(ws => {
      if (widgetModal.index === null) {
        const id = `w${Date.now().toString(36)}`
        return [...ws, { ...w, id }]
      }
      return ws.map((x, j) => (j === widgetModal.index ? { ...w, id: x.id } : x))
    })
    if (!editing) setEditing(true)
    setWidgetModal({ open: false, index: null })
  }
  // Another dashboard is only opened once the changes of this one are saved or discarded.
  const dirty = !!draft && JSON.stringify(draft) !== JSON.stringify(current?.widgets || [])
  useLeaveGuard(dirty, t('leave_unsaved'))
  const full = widgets.length >= MAX_WIDGETS
  const others = list.data?.others_private || []
  const limits = list.data?.limits
  const atLimit = !!limits && limits.max >= 0 && limits.used >= limits.max
  const roleNames = (rs: string[]) => rs.map(r => tc(`role_${r}` as 'role_owner')).join(', ')
  const optsData = opts.data?.report.options

  const metricTitle = (w: Widget) => w.title || t(`m_${w.metric}` as 'm_revenue')
  /** What the figure covers: its period, the filters in force and the comparison. */
  const coverage = (w: Widget) => {
    const { range, compare, owner_id, source } = w.filters
    const pipelines = optsData?.pipelines || []
    const pipeline_id = w.filters.pipeline_id || (w.metric === 'stage_funnel' && pipelines.length > 1 && defaultPipeline(pipelines)?.id)
    return [
      metricDef(w.metric)?.period === 'now' ? tc('now') : tc(`preset_${range}`),
      optsData && pipeline_id && (pipelines.find(p => p.id === pipeline_id)?.name || tc('deleted_pipeline')),
      optsData && owner_id && (optsData.members.find(m => m.id === owner_id)?.name || tc('former_member')),
      source && sourceLabel(source),
      compare && tc('vs_previous'),
    ].filter(Boolean).join(' · ')
  }

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')}
          actions={list.data && canWrite ? (
            <Button icon={PlusIcon} variant={dashboards.length ? 'secondary' : 'primary'} disabled={atLimit} onClick={() => setDashModal({ open: true, dash: null })}>{t('new')}</Button>
          ) : undefined} />

        {atLimit && canWrite && <SectionNote>{t('limit_reached')} {others.length > 0 ? t('limit_others', { n: fmtNumber(others.length) }) : list.data?.can_manage_roles ? t('limit_free') : t('limit_ask')}</SectionNote>}

        {list.isError ? <ErrorCard error={list.error} onRetry={() => list.refetch()} /> : list.isLoading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-36 rounded-panel" />)}</div>
        ) : !dashboards.length ? (
          <EmptyState variant="card" icon={Squares2X2Icon} title={t('empty_title')} description={t('empty_desc')}
            action={canWrite && !atLimit ? <Button icon={PlusIcon} onClick={() => setDashModal({ open: true, dash: null })}>{t('create_first')}</Button> : undefined} />
        ) : current && (
          <>
            <Card padding="sm" className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:p-4">
              <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
                <Field label={t('picker')} srOnlyLabel className="sm:w-72" hint={dirty ? t('picker_locked') : undefined}>
                  <Select value={current.id} disabled={dirty} onChange={e => setSelected(e.target.value)} options={dashboards.map(d => ({ value: d.id, label: d.name }))} />
                </Field>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                  <Badge tone={current.visibility === 'team' ? 'brand' : 'neutral'} icon={current.visibility === 'team' ? UserGroupIcon : LockClosedIcon}>{current.visibility === 'team' ? t('shared') : t('private')}</Badge>
                  {current.default_roles.length > 0 && <span>{t('default_for', { roles: roleNames(current.default_roles) })}</span>}
                  {!current.can_edit && <span className="inline-flex items-center gap-1"><EyeIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('read_only')}</span>}
                </div>
              </div>
              {current.can_edit && canWrite && (
                <div className="flex flex-wrap items-center gap-2">
                  {editing ? (
                    <>
                      <Button size="sm" variant="ghost" onClick={() => { setEditing(false); setDraft(null) }}>{t('discard')}</Button>
                      <Button size="sm" variant="secondary" icon={PlusIcon} disabled={full} onClick={() => setWidgetModal({ open: true, index: null })}>{t('add_widget')}</Button>
                      <Button size="sm" loading={saveLayout.isLoading} onClick={() => saveLayout.mutate()} disabled={!draft}>{t('done')}</Button>
                    </>
                  ) : (
                    <>
                      <Button size="sm" variant="secondary" icon={PencilSquareIcon} onClick={() => { setDraft(current.widgets); setEditing(true) }}>{t('edit_layout')}</Button>
                      <Button size="sm" variant="ghost" icon={Cog6ToothIcon} aria-label={t('settings')} onClick={() => setDashModal({ open: true, dash: current })} />
                      <Button size="sm" variant="ghost" icon={TrashIcon} aria-label={t('delete')} onClick={() => setConfirmDelete(current)} />
                    </>
                  )}
                </div>
              )}
            </Card>

            {editing && full && <p className="-mt-3 text-xs text-muted">{t('widgets_full', { max: fmtNumber(MAX_WIDGETS) })}</p>}
            {current.description && <p className="-mt-2 text-sm text-muted">{current.description}</p>}

            {!widgets.length ? (
              <EmptyState variant="card" icon={Squares2X2Icon} title={t('no_widgets_title')} description={t('no_widgets_desc')}
                action={current.can_edit && canWrite ? <Button icon={PlusIcon} onClick={() => setWidgetModal({ open: true, index: null })}>{t('add_widget')}</Button> : undefined} />
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-12" style={{ gridAutoRows: `${ROW_PX}px` }}>
                {widgets.map((w, i) => (
                  <section key={w.id} aria-label={metricTitle(w)}
                    draggable={editing} onDragStart={() => setDragIndex(i)} onDragEnd={() => setDragIndex(null)}
                    onDragOver={e => { if (editing && dragIndex !== null) e.preventDefault() }}
                    onDrop={e => { e.preventDefault(); if (dragIndex !== null) edit(ws => moveItem(ws, dragIndex, i)); setDragIndex(null) }}
                    className={cn('relative flex min-w-0 flex-col overflow-hidden rounded-panel border bg-surface p-5 shadow-card', SPAN[w.w] || SPAN[6], ROWS[w.h] || ROWS[2],
                      editing ? 'border-dashed border-line-strong' : 'border-line', dragIndex === i && 'opacity-50')}>
                    <header className="mb-3 flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="truncate text-sm font-semibold text-ink">{metricTitle(w)}</h3>
                        <p className="truncate text-xs text-muted" title={coverage(w)}>{coverage(w)}</p>
                      </div>
                      {editing && (
                        <div className="flex shrink-0 items-center gap-0.5 rounded-lg border border-line bg-surface-2 p-0.5" role="toolbar" aria-label={t('w_settings')}>
                          <span className="hidden cursor-grab p-1 text-muted lg:inline-flex" title={t('w_drag')} aria-hidden="true"><ArrowsUpDownIcon className="h-4 w-4" /></span>
                          <IconBtn label={t('w_settings')} onClick={() => setWidgetModal({ open: true, index: i })}><Cog6ToothIcon className="h-4 w-4" /></IconBtn>
                          <Dropdown align="end" label={t('w_more')} triggerClassName="rounded-md p-1 text-muted hover:bg-surface hover:text-ink"
                            trigger={<EllipsisHorizontalIcon className="h-4 w-4" aria-hidden="true" />}
                            items={[
                              { label: t('w_move_earlier'), icon: ArrowLeftIcon, onClick: () => edit(ws => moveItem(ws, i, i - 1)), disabled: i === 0 },
                              { label: t('w_move_later'), icon: ArrowRightIcon, onClick: () => edit(ws => moveItem(ws, i, i + 1)), disabled: i === widgets.length - 1 },
                              { label: t('w_wider'), icon: ArrowsPointingOutIcon, onClick: () => resize(i, 1, 0), disabled: w.w === 12, divider: true },
                              { label: t('w_narrower'), icon: ArrowsPointingInIcon, onClick: () => resize(i, -1, 0), disabled: w.w === WIDTHS[0] },
                              { label: t('w_taller'), icon: ChevronDownIcon, onClick: () => resize(i, 0, 1), disabled: w.h === 4 },
                              { label: t('w_shorter'), icon: ChevronUpIcon, onClick: () => resize(i, 0, -1), disabled: w.h === 1 },
                              { label: t('w_remove'), icon: TrashIcon, onClick: () => edit(ws => ws.filter((_, j) => j !== i)), danger: true, divider: true },
                            ]} />
                        </div>
                      )}
                    </header>
                    <div className="min-h-0 flex-1">
                      {data.isLoading && !data.data ? <Skeleton className="h-full min-h-[60px] w-full" /> : data.isError ? (
                        <p className="text-sm text-danger">{t('w_error')}</p>
                      ) : <WidgetBody w={w} result={data.data?.results[w.id]} />}
                    </div>
                  </section>
                ))}
              </div>
            )}

            {limits && (
              <div className="flex max-w-xs flex-col gap-1.5">
                {limits.max >= 0 && <ProgressBar size="xs" value={limits.used} max={Math.max(1, limits.max)} tone={atLimit ? 'danger' : 'gradient'} aria-label={t('limit', { used: fmtNumber(limits.used), max: fmtNumber(limits.max) })} />}
                <p className="text-xs text-muted">{limits.max >= 0 ? t('limit', { used: fmtNumber(limits.used), max: fmtNumber(limits.max) }) : t('limit_unlimited', { used: fmtNumber(limits.used) })}</p>
              </div>
            )}
          </>
        )}

        {others.length > 0 && canWrite && (
          <Card padding="none">
            <CardHeader title={t('others_title')} subtitle={t('others_desc')} icon={LockClosedIcon} />
            <ul className="divide-y divide-line-soft">
              {others.map(d => (
                <li key={d.id} className="flex items-center gap-3 px-5 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink" dir="auto">{d.name}</p>
                    <p className="text-xs text-muted">{d.creator || t('others_gone')} · {fmtDate(d.created_at)}</p>
                  </div>
                  <Button size="sm" variant="ghost" icon={TrashIcon} aria-label={`${t('delete')}: ${d.name}`} onClick={() => setConfirmDelete(d)} />
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>

      <WidgetModal open={widgetModal.open} onClose={() => setWidgetModal({ open: false, index: null })} advanced={advanced} opts={optsData}
        initial={widgetModal.index !== null ? widgets[widgetModal.index] : null} onSave={saveWidget} />
      <DashModal open={dashModal.open} dash={dashModal.dash} canRoles={!!list.data?.can_manage_roles} onClose={() => setDashModal({ open: false, dash: null })}
        onSaved={d => { qc.invalidateQueries('report-dashboards'); setSelected(d.id) }} />
      <ConfirmDialog open={!!confirmDelete} onClose={() => setConfirmDelete(null)} onConfirm={() => { if (confirmDelete) remove.mutate(confirmDelete.id) }} loading={remove.isLoading} destructive
        title={t('delete_title')} description={t('delete_desc', { name: confirmDelete?.name || '' })} confirmLabel={tc('delete')} />
    </DashboardLayout>
  )
}

function IconBtn({ label, onClick, disabled, danger, children }: { label: string; onClick: () => void; disabled?: boolean; danger?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled}
      className={cn('rounded-md p-1 text-muted transition hover:bg-surface hover:text-ink disabled:opacity-30', danger && 'hover:text-danger')}>{children}</button>
  )
}
