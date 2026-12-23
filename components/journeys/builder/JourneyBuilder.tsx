// Journey builder: canvas + palette + step settings + test panel, with draft
// autosave, undo / redo, keyboard shortcuts, publish (versions) and live stats.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useReactFlow } from '@xyflow/react'
import {
  ArrowUturnLeftIcon, ArrowUturnRightIcon, BeakerIcon, ChartBarIcon, Cog6ToothIcon, EllipsisHorizontalIcon, PauseIcon, PlayIcon, PlusIcon,
  RocketLaunchIcon, UsersIcon, ArchiveBoxIcon, CheckIcon, ExclamationTriangleIcon, Squares2X2Icon, XMarkIcon, ChevronLeftIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, Dropdown, Modal, Select, Spinner, Switch, Tabs, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import { getNodeType } from '@/lib/journeys/registry'
import { dropGoneOutputs, edgeHandle, validateGraph } from '@/lib/journeys/graph'
import { draftSaver } from '@/lib/journeys/draft-saver'
import type { JGraph, JNode } from '@/lib/journeys/types'
import messages from '@/locales/dashboard/journeys/builder'
import common from '@/locales/dashboard/journeys/common'
import nodeMsgs from '@/locales/dashboard/journeys/nodes'
import { JourneyCanvas, NODE_W, type NodeStats } from './JourneyCanvas'
import { Palette } from './Palette'
import { Inspector, type Options } from './Inspector'
import { PublishModal } from './PublishModal'
import { JourneySettingsModal } from './JourneySettingsModal'
import { EnrolmentsModal } from './EnrolmentsModal'
import { ArchiveDialog } from '../ArchiveDialog'
import { SandboxRunner } from '../sandbox/SandboxRunner'
import { useJourneyError } from '../Gate'
import { Notice } from '@/components/settings/Shared'

export interface JourneyRecord {
  id: string; name: string; status: 'draft' | 'active' | 'paused' | 'archived'; paused_reason?: string | null; published_version: number
  draft_graph: JGraph; draft_updated_at: string; settings: Record<string, unknown>; enrolled_total: number; converted_total: number
}
export interface VersionRow { version: number; note: string | null; published_at: string }

const uid = () => `n${Math.random().toString(36).slice(2, 9)}`
const HISTORY = 100

export interface JourneyResponse {
  journey: JourneyRecord; versions: VersionRow[]; adapters: string[]
  /** false: templates cannot go out from the account's numbers. */
  templates: boolean
  /** Messages go out from a WhatsApp Cloud API number. */
  official: boolean
  /** The plan has saved tests. */
  sandbox: boolean
  /** The plan no longer has journeys: to look at, pause and archive only. */
  lapsed: boolean
  /** Contacts in the journey now. */
  active_count: number
}

export function JourneyBuilder({ data, options, canEdit }: { data: JourneyResponse; options: Options; canEdit: boolean }) {
  const { journey, versions, templates, official, lapsed, active_count: inside } = data
  const { t, fmtNumber, isRTL } = useT(messages)
  const { t: tc } = useT(common)
  const { t: tn } = useT(nodeMsgs)
  const errText = useJourneyError()
  const qc = useQueryClient()
  const rf = useReactFlow()
  const readOnly = !canEdit || lapsed || journey.status === 'archived'

  const [graph, setGraph] = useState<JGraph>(journey.draft_graph)
  const [name, setName] = useState(journey.name)
  const [past, setPast] = useState<JGraph[]>([])
  const [future, setFuture] = useState<JGraph[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  // Computer: the test stays open (and keeps its run) next to the settings of a step.
  const [testOpen, setTestOpen] = useState(false)
  const [side, setSide] = useState<'settings' | 'test'>('settings')
  const [archiveOpen, setArchiveOpen] = useState(false)
  const [sheet, setSheet] = useState<'palette' | 'inspector' | 'test' | null>(null)
  const [showStats, setShowStats] = useState(journey.published_version > 0)
  const [statsVersion, setStatsVersion] = useState<number>(journey.published_version)
  const [publishOpen, setPublishOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [enrolOpen, setEnrolOpen] = useState(false)
  const [highlight, setHighlight] = useState<string | null>(null)
  const graphRef = useRef(graph)
  graphRef.current = graph

  // ── Draft save (autosave 1.5 s after the last change, or Ctrl/⌘+S) ─────────
  const draft = useMemo(() => ({ graph, name }), [graph, name])
  const [, saveChanged] = useState(0)
  const shownAt = useRef(journey.draft_updated_at)
  const send = useRef<(d: typeof draft) => Promise<void>>(async () => {})
  send.current = async d => {
    try {
      const body = { graph: d.graph, ...(d.name.trim() ? { name: d.name.trim() } : {}) }
      const { journey: j } = (await axios.put<JourneyResponse>(`/api/journeys/${journey.id}`, body)).data
      shownAt.current = j.draft_updated_at
      qc.setQueryData<JourneyResponse | undefined>(['journey', journey.id], old => old && { ...old, journey: { ...old.journey, name: j.name, draft_graph: j.draft_graph, draft_updated_at: j.draft_updated_at } })
    } catch (e) { toast.error(errText(e, t('save_failed'))); throw e }
  }
  const saver = useRef<ReturnType<typeof draftSaver<typeof draft>>>()
  if (!saver.current) saver.current = draftSaver(draft, d => send.current(d))
  const draftSave = saver.current
  const fromServer = useRef(false)
  if (fromServer.current || readOnly) draftSave.reset(draft)
  else draftSave.set(draft)
  fromServer.current = false
  const dirty = draftSave.dirty
  /** Everything up to now. False: it could not be saved. */
  const saveNow = useCallback(async () => {
    const done = draftSave.flush()
    saveChanged(n => n + 1)
    const ok = await done
    saveChanged(n => n + 1)
    return ok
  }, [draftSave])
  useEffect(() => {
    if (!draftSave.dirty) return
    const h = window.setTimeout(saveNow, 1500)
    return () => window.clearTimeout(h)
  }, [draft, draftSave, saveNow])
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (draftSave.dirty) { e.preventDefault(); e.returnValue = '' } }
    window.addEventListener('beforeunload', warn)
    return () => {
      window.removeEventListener('beforeunload', warn)
      if (!draftSave.dirty) return
      // Left for another page: saved from here, and shown at once when somebody comes back.
      const last = graphRef.current
      qc.setQueryData<JourneyResponse | undefined>(['journey', journey.id], old => old && { ...old, journey: { ...old.journey, draft_graph: last } })
      draftSave.flush()
    }
  }, [draftSave, qc, journey.id])
  // A newer draft from elsewhere (another tab or person), as long as nothing here is unsaved.
  useEffect(() => {
    if (journey.draft_updated_at === shownAt.current || draftSave.dirty || draftSave.saving) return
    shownAt.current = journey.draft_updated_at
    fromServer.current = true
    setGraph(journey.draft_graph); setName(journey.name); setPast([]); setFuture([])
  }, [journey, draftSave])

  const change = useCallback((g: JGraph, opts: { history?: boolean; from?: JGraph } = { history: true }) => {
    if (readOnly) return
    if (opts.history !== false) { const before = opts.from || graphRef.current; setPast(p => [...p.slice(-HISTORY + 1), before]); setFuture([]) }
    setGraph(g)
  }, [readOnly])
  const undo = useCallback(() => {
    setPast(p => { if (!p.length) return p; const prev = p[p.length - 1]; setFuture(f => [graphRef.current, ...f]); setGraph(prev); return p.slice(0, -1) })
  }, [])
  const redo = useCallback(() => {
    setFuture(f => { if (!f.length) return f; const next = f[0]; setPast(p => [...p, graphRef.current]); setGraph(next); return f.slice(1) })
  }, [])

  // ── Stats ────────────────────────────────────────────────────────────────
  const stats = useQuery<{ version: number; nodes: Record<string, NodeStats>; totals: Record<string, number>; email?: Record<string, NonNullable<NodeStats['email']>> }>(['journey-stats', journey.id, statsVersion],
    () => axios.get(`/api/journeys/${journey.id}/stats`, { params: { version: statsVersion } }).then(r => r.data),
    { enabled: showStats && statsVersion > 0, refetchInterval: 30_000, retry: false })

  // Email steps carry sent / opened / clicked next to the flow counts.
  const nodeStats = useMemo(() => {
    if (!showStats || !stats.data) return null
    const email = stats.data.email || {}
    if (!Object.keys(email).length) return stats.data.nodes
    const out: Record<string, NodeStats> = { ...stats.data.nodes }
    for (const [id, e] of Object.entries(email)) out[id] = { ...(out[id] || { entered: 0, waiting: 0, converted: 0, exited: 0, failed: 0 }), email: e }
    return out
  }, [showStats, stats.data])

  // ── Validation (same rules as the server) ──────────────────────────────
  const check = useMemo(() => validateGraph(graph, {
    availableAdapters: new Set(options.adapters), templates, official,
    // Before the pick lists are there, nothing is said about them.
    stages: options.pipelines.length ? new Map(options.pipelines.flatMap(p => p.stages.map(s => [s.id, p.id] as const))) : undefined,
    paused: new Set([...options.sequences, ...options.flows].filter(x => x.is_active === false).map(x => x.id)),
  }), [graph, options, templates, official])
  const issues = useMemo(() => {
    const m: Record<string, 'error' | 'warning'> = {}
    for (const w of check.warnings) if (w.nodeId) m[w.nodeId] = 'warning'
    for (const e of check.errors) if (e.nodeId) m[e.nodeId] = 'error'
    return m
  }, [check])

  // ── Editing ──────────────────────────────────────────────────────────────
  const selectedNode = graph.nodes.find(n => n.id === selected) || null
  const addNode = useCallback((type: string, position?: { x: number; y: number }) => {
    const def = getNodeType(type)
    if (!def || readOnly) return
    if (def.kind === 'trigger' && graph.nodes.some(n => getNodeType(n.type)?.kind === 'trigger')) { toast.error(tn('err_many_triggers')); return }
    const id = uid()
    const from = position ? null : graph.nodes.find(n => n.id === selected) || null
    let pos = position
    if (!pos) {
      if (from) pos = { x: from.position.x, y: from.position.y + 180 }
      else {
        const center = rf.screenToFlowPosition({ x: window.innerWidth / 2, y: window.innerHeight / 2 })
        pos = { x: Math.round((center.x - NODE_W / 2) / 20) * 20, y: Math.round(center.y / 20) * 20 }
      }
    }
    const node: JNode = { id, type, position: pos, config: def.defaults() }
    const edges = [...graph.edges]
    // Tap-to-add after the selected step: connect its first free output.
    if (from && def.kind !== 'trigger') {
      const outs = getNodeType(from.type)?.outputs(from.config) || []
      const free = outs.find(h => !graph.edges.some(e => e.source === from.id && edgeHandle(e) === h))
      if (free) edges.push({ id: `e_${from.id}_${free}_${id}`, source: from.id, target: id, sourceHandle: free })
    }
    change({ nodes: [...graph.nodes, node], edges })
    setSelected(id)
    setSheet(s => (s === 'palette' ? 'inspector' : s))
  }, [graph, selected, readOnly, rf, change, tn])

  const updateNode = (id: string, patch: { config?: JNode['config']; label?: string }) => {
    const g = graphRef.current
    // Typing in a field is one undo step per pause, not per key.
    change(dropGoneOutputs({ ...g, nodes: g.nodes.map(n => (n.id === id ? { ...n, ...(patch.config ? { config: patch.config } : {}), ...(patch.label !== undefined ? { label: patch.label || undefined } : {}) } : n)) }), { history: false })
  }
  const lastSnap = useRef(0)
  const snapshot = () => { if (Date.now() - lastSnap.current > 1200) { setPast(p => [...p.slice(-HISTORY + 1), graphRef.current]); setFuture([]) } lastSnap.current = Date.now() }
  const deleteNode = (id: string) => { change({ nodes: graph.nodes.filter(n => n.id !== id), edges: graph.edges.filter(e => e.source !== id && e.target !== id) }); setSelected(null); setSheet(null) }
  const duplicateNode = (id: string) => {
    const n = graph.nodes.find(x => x.id === id)
    if (!n || getNodeType(n.type)?.kind === 'trigger') return
    const copy: JNode = { ...n, id: uid(), position: { x: n.position.x + 40, y: n.position.y + 40 }, config: JSON.parse(JSON.stringify(n.config)) }
    change({ ...graph, nodes: [...graph.nodes, copy] })
    setSelected(copy.id)
  }

  // Keyboard: ⌘/Ctrl+Z undo, ⇧⌘Z / Ctrl+Y redo, ⌘/Ctrl+S save, ⌘/Ctrl+D duplicate, Esc deselect.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      const typing = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); if (!readOnly) saveNow(); return }
      if (typing) return
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo() }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo() }
      else if (mod && e.key.toLowerCase() === 'd' && selected) { e.preventDefault(); duplicateNode(selected) }
      else if (e.key === 'Escape') setSelected(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // ── Status / publish ────────────────────────────────────────────────────
  const status = useMutation(async (s: 'active' | 'paused' | 'archived') => {
    // An archived journey takes no more changes.
    if (s === 'archived' && !(await saveNow())) return false
    await axios.post(`/api/journeys/${journey.id}/status`, { status: s })
    return true
  }, {
    onSuccess: (done, s) => { setArchiveOpen(false); if (!done) return; toast.success(t(`status_done_${s}`)); qc.invalidateQueries(['journey', journey.id]); qc.invalidateQueries('journeys') },
    onError: (e: unknown) => { toast.error(errText(e)) },
  })
  const publish = useMutation((note: string) => axios.post(`/api/journeys/${journey.id}/publish`, { note }).then(r => r.data as { version: number }), {
    onSuccess: d => { toast.success(t('published', { v: d.version })); setPublishOpen(false); setStatsVersion(d.version); setShowStats(true); qc.invalidateQueries(['journey', journey.id]); qc.invalidateQueries('journeys') },
    onError: (e: unknown) => { toast.error(errText(e)) },
  })
  const doPublish = async (note: string) => {
    if (await saveNow()) publish.mutate(note)
  }

  const hasTrigger = graph.nodes.some(n => getNodeType(n.type)?.kind === 'trigger')
  const saving = draftSave.saving
  const saveState = saving ? t('saving') : dirty ? t('unsaved') : t('all_saved')
  const statusTone = journey.status === 'active' ? 'success' : journey.status === 'paused' ? 'warning' : 'neutral'
  const totals = stats.data?.totals || {}
  const codes = (list: typeof check.errors) => (selectedNode ? list.filter(e => e.nodeId === selectedNode.id).map(e => e.code) : [])
  const showTest = testOpen && (side === 'test' || !selectedNode)

  const inspector = selectedNode && (
    <Inspector node={selectedNode} errors={codes(check.errors)} warnings={codes(check.warnings).filter(w => w !== 'adapter')} options={options} readOnly={readOnly}
      onChange={patch => { snapshot(); updateNode(selectedNode.id, patch) }}
      onDelete={() => deleteNode(selectedNode.id)} onDuplicate={() => duplicateNode(selectedNode.id)}
      onClose={() => { setSelected(null); setSheet(null) }}
      onTestSend={() => { if (window.innerWidth >= 1024) { setTestOpen(true); setSide('test') } else setSheet('test') }} />
  )
  const testPanel = <SandboxRunner target={{ type: 'journey', id: journey.id, name }} layout="narrow" canSave={canEdit} savedTests={data.sandbox} revision={journey.draft_updated_at} onFocusNode={setHighlight} segments={options.segments} />

  return (
    <div className="flex flex-col gap-3">
      {lapsed ? <Notice tone="warning" title={t('lapsed_title')} action={<Button size="sm" href="/dashboard/billing">{tc('upgrade_cta')}</Button>}>{t('lapsed_desc')}</Notice>
        : journey.status === 'paused' && journey.paused_reason === 'plan' && (
          <Notice tone="info" title={t('plan_back_title')} action={canEdit ? <Button size="sm" icon={PlayIcon} loading={status.isLoading} onClick={() => status.mutate('active')}>{t('resume')}</Button> : undefined}>{t('plan_back_desc')}</Notice>
        )}
      {/* Top bar */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface p-2 shadow-card sm:p-2.5">
        <Button href="/dashboard/journeys" size="icon-sm" variant="ghost" icon={ChevronLeftIcon} aria-label={t('back_to_list')} className="rtl:rotate-180" />
        <div className="min-w-0 flex-1 basis-[calc(100%-3rem)] sm:basis-0">
          <input value={name} disabled={readOnly} aria-label={t('journey_name')} dir="auto" maxLength={120}
            onChange={e => setName(e.target.value)} onBlur={() => { if (!name.trim()) setName(journey.name) }}
            className="w-full truncate rounded-lg border border-transparent bg-transparent px-1.5 py-0.5 text-[15px] font-semibold text-ink hover:border-line focus:border-brand-teal focus:outline-none disabled:hover:border-transparent" />
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-1.5 text-2xs text-muted">
            <Badge tone={statusTone} size="sm" dot>{tc(`status_${journey.status}`)}</Badge>
            <span>{journey.published_version ? t('live_version', { v: journey.published_version }) : t('never_published')}</span>
            <span aria-live="polite" className="inline-flex items-center gap-1">{saving ? <Spinner className="h-3 w-3" /> : !dirty && <CheckIcon className="h-3 w-3" aria-hidden="true" />}{saveState}</span>
            {check.errors.length > 0 && <span className="inline-flex items-center gap-1 text-danger"><ExclamationTriangleIcon className="h-3 w-3" aria-hidden="true" />{t('n_errors', { n: check.errors.length })}</span>}
          </div>
        </div>
        <div className="ms-auto hidden items-center gap-1 sm:ms-0 sm:flex">
          <Button size="icon-sm" variant="ghost" icon={ArrowUturnLeftIcon} aria-label={t('undo')} title={t('undo_kbd')} disabled={!past.length || readOnly} onClick={undo} className="rtl:-scale-x-100" />
          <Button size="icon-sm" variant="ghost" icon={ArrowUturnRightIcon} aria-label={t('redo')} title={t('redo_kbd')} disabled={!future.length || readOnly} onClick={redo} className="rtl:-scale-x-100" />
        </div>
        {journey.published_version > 0 && (
          <div className="hidden items-center gap-2 md:flex">
            <Switch size="sm" checked={showStats} onChange={setShowStats} label={t('live_stats')} />
            {showStats && versions.length > 1 && (
              <Select size="sm" value={String(statsVersion)} onChange={e => setStatsVersion(Number(e.target.value))} aria-label={t('stats_version')}
                options={versions.map(v => ({ value: String(v.version), label: t('version_n', { v: v.version }) }))} />
            )}
          </div>
        )}
        {!lapsed && <Button size="sm" variant={showTest ? 'dark' : 'secondary'} icon={BeakerIcon} className="hidden lg:inline-flex" onClick={() => { setTestOpen(!showTest); setSide(showTest ? 'settings' : 'test') }}>{t('test')}</Button>}
        {!lapsed && <Button size="sm" variant="secondary" icon={BeakerIcon} className="ms-auto sm:ms-0 lg:hidden" onClick={() => setSheet('test')}>{t('test')}</Button>}
        {canEdit && !lapsed && journey.status !== 'archived' && <Button size="sm" icon={RocketLaunchIcon} onClick={() => setPublishOpen(true)}>{journey.published_version ? t('publish_changes') : t('publish')}</Button>}
        <Dropdown align="end" label={t('more')} trigger={<EllipsisHorizontalIcon className="h-5 w-5" aria-hidden="true" />} triggerClassName="h-8 w-8 justify-center text-muted hover:bg-surface-3 hover:text-ink"
          items={[
            { label: t('undo'), icon: ArrowUturnLeftIcon, onClick: undo, disabled: !past.length || readOnly },
            { label: t('redo'), icon: ArrowUturnRightIcon, onClick: redo, disabled: !future.length || readOnly },
            { label: t('fit_view'), icon: Squares2X2Icon, onClick: () => rf.fitView({ padding: 0.25, maxZoom: 1, duration: 250 }) },
            { label: showStats ? t('hide_stats') : t('live_stats'), icon: ChartBarIcon, onClick: () => setShowStats(s => !s), disabled: !journey.published_version },
            { label: t('enrolments'), icon: UsersIcon, onClick: () => setEnrolOpen(true), divider: true },
            ...(lapsed ? [] : [{ label: t('settings'), icon: Cog6ToothIcon, onClick: () => setSettingsOpen(true) }]),
            ...(canEdit && journey.status === 'active' ? [{ label: t('pause'), icon: PauseIcon, onClick: () => status.mutate('paused') }] : []),
            ...(canEdit && !lapsed && journey.status === 'paused' ? [{ label: t('resume'), icon: PlayIcon, onClick: () => status.mutate('active') }] : []),
            ...(canEdit && journey.status !== 'archived' ? [{ label: t('archive'), icon: ArchiveBoxIcon, onClick: () => setArchiveOpen(true), danger: true, divider: true }] : []),
          ]} />
      </div>

      {showStats && journey.published_version > 0 && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-live="polite">
          {[['enrolled', (totals.active || 0) + (totals.waiting || 0) + (totals.completed || 0) + (totals.converted || 0) + (totals.exited || 0) + (totals.failed || 0) + (totals.cancelled || 0)],
            ['in_progress', (totals.active || 0) + (totals.waiting || 0)], ['converted', totals.converted || 0], ['finished', (totals.completed || 0) + (totals.exited || 0)]].map(([k, v]) => (
            <div key={k as string} className="rounded-xl border border-line bg-surface px-3 py-2">
              <p className="text-2xs text-muted">{t(`total_${k}` as 'total_enrolled')}</p>
              <p className="text-lg font-semibold tabular-nums text-ink">{stats.isLoading ? '…' : fmtNumber(v as number)}</p>
            </div>
          ))}
        </div>
      )}

      {readOnly && !lapsed && <p className="rounded-xl bg-surface-2 px-3 py-2 text-xs text-muted">{journey.status === 'archived' ? t('archived_hint') : tc('view_only')}</p>}

      <div className={cn("relative flex min-h-[520px] overflow-hidden rounded-2xl border border-line bg-surface shadow-card", showStats && journey.published_version > 0 ? "h-[calc(100dvh-300px)]" : "h-[calc(100dvh-220px)]")}>
        {/* Start side: palette (desktop) */}
        {!readOnly && !testOpen && (
          <aside className="hidden w-60 shrink-0 border-e border-line-soft bg-surface lg:block" aria-label={t('palette')}>
            <Palette hasTrigger={hasTrigger} adapters={options.adapters} onAdd={type => addNode(type)} />
          </aside>
        )}
        <div className="relative min-w-0 flex-1">
          <JourneyCanvas graph={graph} lists={options} selectedId={selected} readOnly={readOnly}
            stats={nodeStats} issues={issues} highlight={highlight}
            onSelect={id => { setSelected(id); if (id) setSide('settings'); if (id && window.innerWidth < 1024) setSheet('inspector') }}
            onChange={change} onDropType={(type, pos) => addNode(type, pos)} />
          {!graph.nodes.length && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center">
              <div className="max-w-xs rounded-2xl border border-dashed border-line bg-surface/90 p-6 backdrop-blur">
                <p className="text-sm font-semibold text-ink">{t('empty_canvas')}</p>
                <p className="mt-1 text-xs text-muted">{t('empty_canvas_desc')}</p>
              </div>
            </div>
          )}
          {/* Mobile / tablet: add-step button */}
          {!readOnly && (
            <div className={cn('absolute top-3 z-10 lg:hidden', isRTL ? 'left-3' : 'right-3')}>
              <Button size="sm" icon={PlusIcon} onClick={() => setSheet('palette')}>{t('add_step')}</Button>
            </div>
          )}
        </div>
        {/* End side: step settings or test panel (desktop) */}
        {(selectedNode || testOpen) && (
          <aside className="hidden w-[380px] shrink-0 border-s border-line-soft bg-surface lg:flex lg:flex-col" aria-label={showTest ? t('test') : t('step_settings')}>
            {selectedNode && testOpen && (
              <div className="border-b border-line-soft p-2">
                <Tabs value={showTest ? 'test' : 'settings'} onChange={v => setSide(v as typeof side)} idPrefix="jside" aria-label={t('step_settings')} variant="segmented" size="sm" fullWidth
                  tabs={[{ id: 'settings', label: t('tab_settings'), icon: Cog6ToothIcon }, { id: 'test', label: t('test'), icon: BeakerIcon }]} />
              </div>
            )}
            {testOpen && (
              <div className={cn('min-h-0 flex-1 flex-col', showTest ? 'flex' : 'hidden')}>
                <div className="flex items-center gap-2 border-b border-line-soft p-3">
                  <BeakerIcon className="h-5 w-5 text-muted" aria-hidden="true" />
                  <h2 className="flex-1 text-[15px] font-semibold text-ink">{t('test_title')}</h2>
                  <Button size="icon-sm" variant="ghost" icon={XMarkIcon} aria-label={t('close_panel')} onClick={() => { setTestOpen(false); setSide('settings') }} />
                </div>
                <div className="flex-1 overflow-y-auto p-3">{testPanel}</div>
              </div>
            )}
            {!showTest && <div className="min-h-0 flex-1">{inspector}</div>}
          </aside>
        )}
      </div>
      <p className="hidden text-2xs text-muted lg:block">{t('shortcuts')}</p>

      {/* Mobile sheets */}
      <Modal open={sheet === 'palette'} onClose={() => setSheet(null)} title={t('add_step')} size="md">
        <div className="-mx-5 -my-2 h-[60vh]"><Palette hasTrigger={hasTrigger} adapters={options.adapters} onAdd={type => addNode(type)} /></div>
      </Modal>
      <Modal open={sheet === 'inspector' && !!selectedNode} onClose={() => setSheet(null)} size="md" title={t('step_settings')}>
        <div className="-mx-5 -my-2 max-h-[70vh]">{inspector}</div>
      </Modal>
      <Modal open={sheet === 'test'} onClose={() => setSheet(null)} size="xl" title={t('test_title')}>{testPanel}</Modal>

      <PublishModal open={publishOpen} onClose={() => setPublishOpen(false)} check={check} graph={graph} loading={publish.isLoading || saving}
        isUpdate={journey.published_version > 0} onSelectNode={id => { setPublishOpen(false); setSelected(id); setSide('settings'); rf.fitView({ nodes: [{ id }], padding: 1.2, duration: 300, maxZoom: 1.1 }) }}
        onPublish={doPublish} />
      <JourneySettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} journeyId={journey.id} settings={journey.settings} canEdit={canEdit} />
      <ArchiveDialog open={archiveOpen} onClose={() => setArchiveOpen(false)} inside={inside} loading={status.isLoading}
        onArchive={() => status.mutate('archived')} onPause={journey.status === 'active' ? () => status.mutate('paused') : undefined} />
      <EnrolmentsModal open={enrolOpen} onClose={() => setEnrolOpen(false)} journeyId={journey.id} graph={graph} canEdit={canEdit} active={!lapsed && journey.status === 'active'} />
    </div>
  )
}

