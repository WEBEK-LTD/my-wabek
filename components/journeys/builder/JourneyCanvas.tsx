// The journey canvas (React Flow): pan / zoom (mouse, trackpad, touch), minimap,
// snap-to-grid, drag from the palette, keyboard (arrows move, Delete removes).
// The journey graph stays the source of truth; React Flow only renders it.
import React, { memo, useCallback, useMemo, useRef, useState } from 'react'
import {
  Background, BackgroundVariant, Controls, Handle, MarkerType, MiniMap, Position, ReactFlow, useReactFlow,
  type Connection, type Edge, type EdgeChange, type Node, type NodeChange, type NodeProps,
} from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { ExclamationCircleIcon, ExclamationTriangleIcon } from '@heroicons/react/24/solid'
import { cn } from '@/components/ui'
import { useTheme } from '@/hooks/useTheme'
import { useT } from '@/lib/i18n-local'
import { getNodeType } from '@/lib/journeys/registry'
import { edgeHandle } from '@/lib/journeys/graph'
import type { JGraph, JNode } from '@/lib/journeys/types'
import messages from '@/locales/dashboard/journeys/nodes'
import builderMsgs from '@/locales/dashboard/journeys/builder'
import { FALLBACK_ICON, GROUP_ACCENT, NODE_ICON, groupOf, handleLabel, nodeSummary, typeLabel, type PickLists } from '../nodeMeta'

export const NODE_W = 248
export const DRAG_MIME = 'application/x-wabek-journey-node'

export interface NodeStats {
  entered: number; waiting: number; converted: number; exited: number; failed: number
  /** Email steps (migration 335): emails sent, opened, clicked. */
  email?: { sent: number; opened: number; clicked: number }
}

type CardData = {
  node: JNode
  lists: PickLists
  stats: NodeStats | null
  issue: 'error' | 'warning' | null
  highlight: boolean
}
type CardNode = Node<CardData, 'journey'>

const JourneyCard = memo(function JourneyCard({ data, selected }: NodeProps<CardNode>) {
  const { t, lang, dir, fmtNumber } = useT(messages)
  const { t: tb } = useT(builderMsgs)
  const n = data.node
  const def = getNodeType(n.type)
  const group = groupOf(n.type)
  const accent = GROUP_ACCENT[group]
  const Icon = NODE_ICON[n.type] || FALLBACK_ICON
  const outs = def ? def.outputs(n.config) : []
  const summary = nodeSummary(n, t, data.lists)
  const isTrigger = def?.kind === 'trigger'
  const isGoal = def?.kind === 'goal'
  return (
    <div dir={dir}
      className={cn('group relative rounded-2xl border bg-surface shadow-card transition-shadow',
        selected ? 'border-brand-teal ring-4 ring-brand-teal/20' : 'border-line hover:border-line-strong',
        data.issue === 'error' && !selected && 'border-danger ring-2 ring-danger/15',
        data.highlight && 'ring-4 ring-[#25D366]/40')}
      style={{ width: NODE_W }}>
      <div className={cn('h-1.5 rounded-t-2xl', accent.bar)} aria-hidden="true" />
      {!isTrigger && <Handle type="target" position={Position.Top} className="!h-3 !w-3 !border-2 !border-surface !bg-line-strong" />}
      <div className="flex items-start gap-2.5 px-3.5 pb-3 pt-2.5">
        <span className={cn('mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px]', accent.tile)}>
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="truncate text-[13px] font-semibold leading-5 text-ink">{n.label || typeLabel(n.type, t, lang)}</p>
            {data.issue === 'error' && <ExclamationCircleIcon className="h-4 w-4 shrink-0 text-danger" aria-label={tb('has_errors')} />}
            {data.issue === 'warning' && <ExclamationTriangleIcon className="h-4 w-4 shrink-0 text-warning" aria-label={tb('has_warnings')} />}
          </div>
          {n.label && <p className="truncate text-2xs text-muted">{typeLabel(n.type, t, lang)}</p>}
          {summary && <p className="mt-0.5 line-clamp-2 text-xs leading-[18px] text-body" dir="auto">{summary}</p>}
        </div>
      </div>
      {data.stats && (
        <div className="grid grid-cols-3 border-t border-line-soft text-center">
          {(isGoal ? [['entered', tb('stat_reached')], ['converted', tb('stat_converted')]] : [['entered', tb('stat_entered')], ['waiting', tb('stat_waiting')], ['converted', tb('stat_converted')]]).map(([k, label]) => (
            <div key={k} className="px-1 py-1.5">
              <p className="text-[13px] font-semibold tabular-nums text-ink">{fmtNumber(data.stats![k as 'entered' | 'waiting' | 'converted'])}</p>
              <p className="text-2xs text-muted">{label}</p>
            </div>
          ))}
        </div>
      )}
      {data.stats?.email && (
        <div className="grid grid-cols-3 border-t border-line-soft text-center">
          {([['sent', tb('stat_emailed')], ['opened', tb('stat_opened')], ['clicked', tb('stat_clicked')]] as const).map(([k, label]) => {
            const e = data.stats!.email!
            const pct = k !== 'sent' && e.sent > 0 ? Math.round((e[k] / e.sent) * 100) : null
            return (
              <div key={k} className="px-1 py-1.5">
                <p className="text-[13px] font-semibold tabular-nums text-ink">{fmtNumber(e[k])}{pct !== null && <span className="ms-1 text-2xs font-normal text-muted">{fmtNumber(pct)}%</span>}</p>
                <p className="text-2xs text-muted">{label}</p>
              </div>
            )
          })}
        </div>
      )}
      {outs.length > 0 && (
        <div className="relative h-5" aria-hidden={outs.length === 1}>
          {outs.map((h, i) => {
            const left = `${((i + 1) / (outs.length + 1)) * 100}%`
            const label = handleLabel(h, t)
            return (
              <React.Fragment key={h}>
                {label && <span className="pointer-events-none absolute -bottom-1 -translate-x-1/2 whitespace-nowrap rounded-full bg-surface-3 px-1.5 text-2xs font-medium text-body" style={{ left }}>{label}</span>}
                <Handle id={h} type="source" position={Position.Bottom} style={{ left }}
                  className="!-bottom-1.5 !h-3 !w-3 !border-2 !border-surface !bg-brand-teal" />
              </React.Fragment>
            )
          })}
        </div>
      )}
    </div>
  )
})

const nodeTypes = { journey: JourneyCard }

export interface CanvasProps {
  graph: JGraph
  lists: PickLists
  selectedId: string | null
  stats: Record<string, NodeStats> | null
  issues: Record<string, 'error' | 'warning'>
  highlight?: string | null
  readOnly: boolean
  onSelect: (id: string | null) => void
  /** history: whether this change is an undo step (false while dragging); from: what undo goes back to, when not the graph of now. */
  onChange: (g: JGraph, opts?: { history?: boolean; from?: JGraph }) => void
  onDropType: (type: string, position: { x: number; y: number }) => void
}

export function JourneyCanvas({ graph, lists, selectedId, stats, issues, highlight, readOnly, onSelect, onChange, onDropType }: CanvasProps) {
  const { isDark } = useTheme()
  const { isRTL } = useT(messages)
  const rf = useReactFlow()
  const wrap = useRef<HTMLDivElement>(null)
  // Controlled flow: keep React Flow's measured sizes (minimap, fit view).
  const [dims, setDims] = useState<Record<string, { width: number; height: number }>>({})

  const nodes: CardNode[] = useMemo(() => graph.nodes.map(n => ({
    id: n.id, type: 'journey', position: n.position, selected: n.id === selectedId, ...(dims[n.id] ? { measured: dims[n.id] } : {}),
    deletable: !readOnly, draggable: !readOnly,
    data: { node: n, lists, stats: stats ? stats[n.id] || { entered: 0, waiting: 0, converted: 0, exited: 0, failed: 0 } : null, issue: issues[n.id] || null, highlight: highlight === n.id },
  })), [graph.nodes, selectedId, readOnly, lists, stats, issues, highlight, dims])

  const edges: Edge[] = useMemo(() => graph.edges.map(e => ({
    id: e.id, source: e.source, target: e.target, sourceHandle: edgeHandle(e), type: 'smoothstep', deletable: !readOnly,
    markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 },
    className: 'journey-edge',
  })), [graph.edges, readOnly])

  /** The graph before the drag that is going on: one drag is one undo step. */
  const beforeDrag = useRef<JGraph | null>(null)

  const onNodesChange = useCallback((changes: NodeChange<CardNode>[]) => {
    let moved = false, removed = false, endDrag = false
    let next = graph
    const sized: Record<string, { width: number; height: number }> = {}
    for (const c of changes) {
      if (c.type === 'dimensions' && c.dimensions) { sized[c.id] = { width: c.dimensions.width, height: c.dimensions.height }; continue }
      if (c.type === 'position' && c.position) {
        moved = true
        if (c.dragging) beforeDrag.current = beforeDrag.current || graph
        else endDrag = true
        next = { ...next, nodes: next.nodes.map(n => (n.id === c.id ? { ...n, position: { x: Math.round(c.position!.x), y: Math.round(c.position!.y) } } : n)) }
      } else if (c.type === 'position' && c.dragging === false) endDrag = true
      else if (c.type === 'remove' && !readOnly) {
        removed = true
        next = { nodes: next.nodes.filter(n => n.id !== c.id), edges: next.edges.filter(e => e.source !== c.id && e.target !== c.id) }
      } else if (c.type === 'select' && c.selected) onSelect(c.id)
    }
    if (Object.keys(sized).length) setDims(d => ({ ...d, ...sized }))
    if (removed) { onSelect(null); onChange(next, { history: true }) }
    else if (moved || endDrag) {
      const from = beforeDrag.current || graph
      if (endDrag) beforeDrag.current = null
      const same = from.nodes.every(n => { const now = next.nodes.find(x => x.id === n.id); return now?.position.x === n.position.x && now.position.y === n.position.y })
      onChange(next, { history: endDrag && !same, from })
    }
  }, [graph, onChange, onSelect, readOnly])

  const onEdgesChange = useCallback((changes: EdgeChange[]) => {
    const removeIds = new Set(changes.filter(c => c.type === 'remove').map(c => (c as { id: string }).id))
    if (removeIds.size && !readOnly) onChange({ ...graph, edges: graph.edges.filter(e => !removeIds.has(e.id)) }, { history: true })
  }, [graph, onChange, readOnly])

  const onConnect = useCallback((c: Connection) => {
    if (readOnly || !c.source || !c.target || c.source === c.target) return
    const handle = c.sourceHandle || 'next'
    // One edge per output: a new connection replaces the old one.
    const edges = graph.edges.filter(e => !(e.source === c.source && edgeHandle(e) === handle))
    edges.push({ id: `e_${c.source}_${handle}_${c.target}`.slice(0, 64), source: c.source, target: c.target, sourceHandle: handle })
    onChange({ ...graph, edges }, { history: true })
  }, [graph, onChange, readOnly])

  const isValidConnection = useCallback((c: Connection | Edge) => {
    if (c.source === c.target) return false
    const target = graph.nodes.find(n => n.id === c.target)
    return !!target && getNodeType(target.type)?.kind !== 'trigger'
  }, [graph.nodes])

  // Open tall journeys at a readable zoom with the start step at the top (instead of a tiny fit).
  const onInit = useCallback(() => {
    const el = wrap.current
    if (!el || !graph.nodes.length) return
    const xs = graph.nodes.map(n => n.position.x), ys = graph.nodes.map(n => n.position.y)
    const minX = Math.min(...xs), maxX = Math.max(...xs) + NODE_W, minY = Math.min(...ys), maxY = Math.max(...ys) + 160
    const W = el.clientWidth, H = el.clientHeight
    const fit = Math.min(W / (maxX - minX + 120), H / (maxY - minY + 120), 1)
    const zoom = Math.max(fit, W < 600 ? 0.7 : 0.75)
    if (zoom === fit) { rf.fitView({ padding: 0.15, maxZoom: 1 }); return }
    rf.setViewport({ zoom, x: W / 2 - ((minX + maxX) / 2) * zoom, y: 40 - minY * zoom })
  }, [graph.nodes, rf])

  const onDrop = useCallback((ev: React.DragEvent) => {
    const type = ev.dataTransfer.getData(DRAG_MIME)
    if (!type || readOnly) return
    ev.preventDefault()
    const p = rf.screenToFlowPosition({ x: ev.clientX, y: ev.clientY })
    onDropType(type, { x: Math.round((p.x - NODE_W / 2) / 20) * 20, y: Math.round(p.y / 20) * 20 })
  }, [rf, onDropType, readOnly])

  return (
    // React Flow geometry stays LTR; node cards and panels follow the UI direction.
    <div ref={wrap} dir="ltr" className="journey-canvas h-full w-full" onDragOver={e => { if (!readOnly) { e.preventDefault(); e.dataTransfer.dropEffect = 'move' } }} onDrop={onDrop}>
      <ReactFlow<CardNode, Edge>
        nodes={nodes} edges={edges} nodeTypes={nodeTypes}
        onNodesChange={onNodesChange} onEdgesChange={onEdgesChange} onConnect={onConnect} isValidConnection={isValidConnection}
        onPaneClick={() => onSelect(null)}
        colorMode={isDark ? 'dark' : 'light'}
        snapToGrid snapGrid={[20, 20]} onInit={onInit} minZoom={0.2} maxZoom={1.75}
        nodesConnectable={!readOnly} elementsSelectable deleteKeyCode={readOnly ? null : ['Delete', 'Backspace']}
        multiSelectionKeyCode={null} selectionKeyCode={null} panOnScroll={false} zoomOnDoubleClick={false}
        defaultEdgeOptions={{ type: 'smoothstep' }} proOptions={{ hideAttribution: false }}>
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.2} className="!bg-surface-2" />
        <MiniMap pannable zoomable position={isRTL ? 'bottom-left' : 'bottom-right'} className="!hidden !rounded-xl !border !border-line !bg-surface md:!block"
          nodeColor={n => GROUP_ACCENT[groupOf((n.data as CardData).node.type)].mini} nodeBorderRadius={8} maskColor={isDark ? 'rgba(4,20,22,0.6)' : 'rgba(240,245,245,0.7)'} />
        <Controls position={isRTL ? 'bottom-right' : 'bottom-left'} showInteractive={!readOnly} className="!overflow-hidden !rounded-xl !border !border-line !shadow-card" />
      </ReactFlow>
    </div>
  )
}
