// Deal board: one column per stage, drag & drop between and inside columns.
//
//  · Mouse / pen: press and move (5 px) to drag.
//  · Touch: press and hold (~250 ms) to pick a card up, then drag; a quick
//    swipe still scrolls the board.
//  · Keyboard: focus a card, Space / Enter picks it up, arrow keys move it
//    (left/right = stage, up/down = position; mirrored in RTL), Space / Enter
//    drops, Escape cancels. Every step is announced (aria-live).
//  · While dragging with a pointer, "Won" / "Lost" zones appear at the bottom.
//
// No drag library: pointer + touch events, document.elementFromPoint hit
// testing, edge auto-scroll. The parent applies the move (optimistic update).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { PlusIcon, TrophyIcon, XCircleIcon, InboxIcon } from '@heroicons/react/24/outline'
import { Button, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/deals/deals'
import type { CrmDeal, CrmStage } from '@/lib/crm/types'
import { currencyTotals, type DealSum } from '@/lib/crm/logic'
import { DealCard } from './DealCard'
import { useMoney } from './format'

export interface BoardMove { dealId: string; toStageId: string; beforeId: string | null; afterId: string | null }

export interface KanbanBoardProps {
  stages: CrmStage[]
  /** Deals of the shown pipeline, any order (sorted by position here). */
  deals: CrmDeal[]
  /** Totals of all deals the filters name, also of those not loaded. */
  sums: DealSum[]
  currency: string
  canEdit: boolean
  onMove: (m: BoardMove) => void
  onCloseDeal: (dealId: string, status: 'won' | 'lost') => void
  onOpen: (dealId: string) => void
  onAdd: (stageId: string) => void
}

type Drag = {
  id: string
  mode: 'pointer' | 'keyboard'
  fromStage: string
  fromIndex: number
  overStage: string | null
  overIndex: number
  zone: 'won' | 'lost' | null
  // pointer mode
  x: number; y: number; offX: number; offY: number; w: number
}

const LONG_PRESS_MS = 250
const MOUSE_SLOP = 5
const TOUCH_SLOP = 8
const EDGE = 64

export function KanbanBoard({ stages, deals, sums, currency, canEdit, onMove, onCloseDeal, onOpen, onAdd }: KanbanBoardProps) {
  const { t, fmtNumber, isRTL } = useT(messages)
  const { money, moneyCompact } = useMoney()
  const scroller = useRef<HTMLDivElement>(null)
  const cardRefs = useRef(new Map<string, HTMLDivElement>())
  const [drag, setDrag] = useState<Drag | null>(null)
  const dragRef = useRef<Drag | null>(null)
  dragRef.current = drag
  const [announce, setAnnounce] = useState('')
  const suppressClick = useRef(false)
  const pending = useRef<{ id: string; x: number; y: number; type: string; timer?: number; el: HTMLElement } | null>(null)
  const lastPoint = useRef<{ x: number; y: number } | null>(null)

  // Columns as stored (sorted by position).
  const columns = useMemo(() => {
    const by: Record<string, CrmDeal[]> = {}
    for (const s of stages) by[s.id] = []
    for (const d of deals) (by[d.stage_id] ||= []).push(d)
    for (const k of Object.keys(by)) by[k].sort((a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at))
    return by
  }, [stages, deals])

  const dealById = useMemo(() => new Map(deals.map(d => [d.id, d])), [deals])
  const stageById = useMemo(() => new Map(stages.map(s => [s.id, s])), [stages])

  // Columns as shown while dragging (the card moved to its drop position).
  const view = useMemo(() => {
    if (!drag || !drag.overStage) return columns
    const out: Record<string, CrmDeal[]> = {}
    for (const k of Object.keys(columns)) out[k] = columns[k].filter(d => d.id !== drag.id)
    const card = dealById.get(drag.id)
    if (card && out[drag.overStage]) out[drag.overStage].splice(Math.min(drag.overIndex, out[drag.overStage].length), 0, card)
    return out
  }, [columns, drag, dealById])

  const say = useCallback((key: 'dnd_picked' | 'dnd_moved' | 'dnd_dropped' | 'dnd_cancel', d: Drag, title: string) => {
    const stageId = key === 'dnd_cancel' ? d.fromStage : d.overStage || d.fromStage
    const list = view[stageId] || []
    setAnnounce(t(key, { title, stage: stageById.get(stageId)?.name || '', pos: (key === 'dnd_cancel' ? d.fromIndex : d.overIndex) + 1, count: Math.max(list.length, 1) }))
  }, [t, stageById, view])

  // ── Finish a drag ──────────────────────────────────────────────────────────
  const finish = useCallback((d: Drag, commit: boolean) => {
    setDrag(null)
    const deal = dealById.get(d.id)
    if (!deal || !commit) { if (deal) say('dnd_cancel', d, deal.title); return }
    if (d.zone) { onCloseDeal(d.id, d.zone); return }
    if (!d.overStage) return
    if (d.overStage === d.fromStage && d.overIndex === d.fromIndex) return
    const list = (columns[d.overStage] || []).filter(x => x.id !== d.id)
    const idx = Math.min(d.overIndex, list.length)
    onMove({ dealId: d.id, toStageId: d.overStage, beforeId: list[idx - 1]?.id || null, afterId: list[idx]?.id || null })
    setAnnounce(t('dnd_dropped', { title: deal.title, stage: stageById.get(d.overStage)?.name || '' }))
  }, [columns, dealById, onCloseDeal, onMove, say, stageById, t])

  // ── Pointer drag ───────────────────────────────────────────────────────────
  const hitTest = useCallback((x: number, y: number, d: Drag): Drag => {
    const el = document.elementFromPoint(x, y) as HTMLElement | null
    const zone = el?.closest('[data-crm-zone]')?.getAttribute('data-crm-zone') as 'won' | 'lost' | null
    if (zone) return { ...d, zone, overStage: null }
    const col = el?.closest('[data-crm-stage]') as HTMLElement | null
    if (!col) return { ...d, zone: null }
    const stageId = col.getAttribute('data-crm-stage') as string
    const cards = Array.from(col.querySelectorAll<HTMLElement>('[data-crm-card]')).filter(c => c.getAttribute('data-crm-card') !== d.id)
    let index = cards.length
    for (let i = 0; i < cards.length; i++) {
      const r = cards[i].getBoundingClientRect()
      if (y < r.top + r.height / 2) { index = i; break }
    }
    return { ...d, zone: null, overStage: stageId, overIndex: index }
  }, [])

  const startPointerDrag = useCallback((id: string, el: HTMLElement, x: number, y: number) => {
    const deal = dealById.get(id)
    if (!deal) return
    const r = el.getBoundingClientRect()
    const fromIndex = (columns[deal.stage_id] || []).findIndex(d => d.id === id)
    const d: Drag = { id, mode: 'pointer', fromStage: deal.stage_id, fromIndex, overStage: deal.stage_id, overIndex: fromIndex, zone: null, x, y, offX: x - r.left, offY: y - r.top, w: r.width }
    suppressClick.current = true
    lastPoint.current = { x, y }
    setDrag(d)
    if (navigator.vibrate) try { navigator.vibrate(10) } catch { /* not allowed */ }
    say('dnd_picked', d, deal.title)
  }, [columns, dealById, say])

  useEffect(() => {
    const onMoveEv = (x: number, y: number, ev?: Event) => {
      const p = pending.current
      const d = dragRef.current
      if (p && !d) {
        const dist = Math.hypot(x - p.x, y - p.y)
        if (p.type === 'touch') { if (dist > TOUCH_SLOP) { window.clearTimeout(p.timer); pending.current = null } return }
        if (dist > MOUSE_SLOP) { pending.current = null; startPointerDrag(p.id, p.el, x, y) }
        return
      }
      if (!d || d.mode !== 'pointer') return
      if (ev && ev.cancelable) ev.preventDefault()
      lastPoint.current = { x, y }
      setDrag(prev => (prev ? hitTest(x, y, { ...prev, x, y }) : prev))
    }
    const onPointerMove = (e: PointerEvent) => { if (e.pointerType !== 'touch') onMoveEv(e.clientX, e.clientY) }
    const onTouchMove = (e: TouchEvent) => { const tch = e.touches[0]; if (tch) onMoveEv(tch.clientX, tch.clientY, e) }
    const onUp = () => {
      const p = pending.current
      if (p) { window.clearTimeout(p.timer); pending.current = null }
      const d = dragRef.current
      if (d && d.mode === 'pointer') finish(d, true)
      window.setTimeout(() => { suppressClick.current = false }, 0)
    }
    // Touch drags are driven by touch events: a pointercancel from the browser
    // taking over the gesture must not drop them.
    const onPointerCancel = (e: PointerEvent) => { if (e.pointerType !== 'touch') onCancel() }
    const onCancel = () => {
      const p = pending.current
      if (p) { window.clearTimeout(p.timer); pending.current = null }
      const d = dragRef.current
      if (d && d.mode === 'pointer') finish(d, false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && dragRef.current?.mode === 'pointer') finish(dragRef.current, false) }
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('touchmove', onTouchMove, { passive: false })
    window.addEventListener('pointerup', onUp)
    window.addEventListener('touchend', onUp)
    window.addEventListener('pointercancel', onPointerCancel)
    window.addEventListener('touchcancel', onCancel)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('touchmove', onTouchMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('touchend', onUp)
      window.removeEventListener('pointercancel', onPointerCancel)
      window.removeEventListener('touchcancel', onCancel)
      window.removeEventListener('keydown', onKey)
    }
  }, [finish, hitTest, startPointerDrag])

  // Edge auto-scroll while dragging (board horizontally, page vertically).
  const pointerDragging = drag?.mode === 'pointer'
  useEffect(() => {
    if (!pointerDragging) return
    let raf = 0
    const tick = () => {
      const p = lastPoint.current
      const sc = scroller.current
      if (p && sc) {
        const r = sc.getBoundingClientRect()
        if (p.x < r.left + EDGE) sc.scrollLeft -= Math.ceil((r.left + EDGE - p.x) / 4)
        else if (p.x > r.right - EDGE) sc.scrollLeft += Math.ceil((p.x - (r.right - EDGE)) / 4)
        if (p.y < EDGE) window.scrollBy(0, -Math.ceil((EDGE - p.y) / 4))
        else if (p.y > window.innerHeight - EDGE) window.scrollBy(0, Math.ceil((p.y - (window.innerHeight - EDGE)) / 4))
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [pointerDragging])

  // Keep the keyboard-dragged card focused when it moves to another column.
  useEffect(() => {
    if (drag?.mode === 'keyboard') cardRefs.current.get(drag.id)?.focus({ preventScroll: false })
  }, [drag?.mode, drag?.id, drag?.overStage, drag?.overIndex])

  const onCardPointerDown = (e: React.PointerEvent<HTMLDivElement>, id: string) => {
    if (!canEdit || dragRef.current || e.button !== 0) return
    const el = e.currentTarget
    const p = { id, x: e.clientX, y: e.clientY, type: e.pointerType, el } as NonNullable<typeof pending.current>
    if (e.pointerType === 'touch') {
      p.timer = window.setTimeout(() => {
        if (pending.current?.id === id) { pending.current = null; startPointerDrag(id, el, p.x, p.y) }
      }, LONG_PRESS_MS)
    }
    pending.current = p
  }

  // ── Keyboard drag ──────────────────────────────────────────────────────────
  const onCardKeyDown = (e: React.KeyboardEvent<HTMLDivElement>, deal: CrmDeal) => {
    const d = dragRef.current
    if (!d) {
      if (e.key === 'Enter') { e.preventDefault(); onOpen(deal.id); return }
      if (e.key === ' ' && canEdit) {
        e.preventDefault()
        const fromIndex = (columns[deal.stage_id] || []).findIndex(x => x.id === deal.id)
        const nd: Drag = { id: deal.id, mode: 'keyboard', fromStage: deal.stage_id, fromIndex, overStage: deal.stage_id, overIndex: fromIndex, zone: null, x: 0, y: 0, offX: 0, offY: 0, w: 0 }
        setDrag(nd)
        say('dnd_picked', nd, deal.title)
      }
      return
    }
    if (d.mode !== 'keyboard' || d.id !== deal.id) return
    const order = stages.map(s => s.id)
    const col = order.indexOf(d.overStage || d.fromStage)
    let next: Drag | null = null
    const len = (sid: string) => (columns[sid] || []).filter(x => x.id !== d.id).length
    const forward = isRTL ? 'ArrowLeft' : 'ArrowRight'
    const back = isRTL ? 'ArrowRight' : 'ArrowLeft'
    if (e.key === forward && col < order.length - 1) next = { ...d, overStage: order[col + 1], overIndex: Math.min(d.overIndex, len(order[col + 1])) }
    else if (e.key === back && col > 0) next = { ...d, overStage: order[col - 1], overIndex: Math.min(d.overIndex, len(order[col - 1])) }
    else if (e.key === 'ArrowUp' && d.overIndex > 0) next = { ...d, overIndex: d.overIndex - 1 }
    else if (e.key === 'ArrowDown' && d.overIndex < len(d.overStage || d.fromStage)) next = { ...d, overIndex: d.overIndex + 1 }
    else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); finish(d, true); return }
    else if (e.key === 'Escape' || e.key === 'Tab') { if (e.key === 'Escape') e.preventDefault(); finish(d, false); return }
    if (e.key.startsWith('Arrow')) e.preventDefault()
    if (next) { setDrag(next); say('dnd_moved', next, deal.title) }
  }

  const dragged = drag ? dealById.get(drag.id) : null

  return (
    <div className="relative">
      <p id="crm-dnd-help" className="sr-only">{t('dnd_help')}</p>
      <div aria-live="assertive" className="sr-only">{announce}</div>

      <div
        ref={scroller}
        className={cn('-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-4 sm:mx-0 sm:snap-none sm:px-0',
          drag?.mode === 'pointer' && 'cursor-grabbing select-none')}
        role="list"
        aria-label={t('board_label')}
      >
        {stages.map(stage => {
          const list = view[stage.id] || []
          const [main = { currency, count: 0, value: 0, weighted: 0 }, ...others] = currencyTotals(sums.filter(x => x.stage_id === stage.id), currency)
          const count = others.reduce((n, x) => n + x.count, main.count)
          const isOver = !!drag && drag.overStage === stage.id && drag.overStage !== drag.fromStage
          return (
            <section
              key={stage.id}
              role="listitem"
              data-crm-stage={stage.id}
              aria-label={t('stage_aria', { stage: stage.name, n: count })}
              className={cn(
                'flex w-[84vw] max-w-[300px] shrink-0 snap-center flex-col rounded-panel border bg-surface-2/70 transition-colors sm:w-[280px]',
                isOver ? 'border-brand-teal/60 bg-chip/50' : 'border-line-soft',
              )}
            >
              <header className="relative overflow-hidden rounded-t-panel px-3.5 pb-3 pt-3.5">
                <span className="absolute inset-x-0 top-0 h-1" style={{ backgroundColor: stage.color }} aria-hidden="true" />
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: stage.color }} aria-hidden="true" />
                  <h3 className="min-w-0 flex-1 truncate text-[13.5px] font-semibold text-ink" dir="auto">{stage.name}</h3>
                  <span className="tabular rounded-full bg-surface px-2 py-0.5 text-[11px] font-semibold text-muted ring-1 ring-line-soft">{fmtNumber(count)}</span>
                  {canEdit && (
                    <Button size="icon-sm" variant="ghost" icon={PlusIcon} aria-label={t('add_to_stage', { stage: stage.name })} onClick={() => onAdd(stage.id)} className="-me-1.5 h-7 w-7" />
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 ps-[18px]">
                  <span className="tabular text-sm font-bold text-ink" title={money(main.value, main.currency)}><bdi>{moneyCompact(main.value, main.currency)}</bdi></span>
                  <span className="tabular text-[11px] text-muted">{t('weighted_short', { v: moneyCompact(main.weighted, main.currency) })} · {t('pct', { n: stage.probability })}</span>
                </div>
                {others.map(x => (
                  <p key={x.currency} className="mt-0.5 flex flex-wrap items-baseline gap-x-2 ps-[18px]">
                    <span className="tabular text-xs font-semibold text-body" title={money(x.value, x.currency)}><bdi>{moneyCompact(x.value, x.currency)}</bdi></span>
                    <span className="tabular text-[11px] text-muted">{t('weighted_short', { v: moneyCompact(x.weighted, x.currency) })}</span>
                  </p>
                ))}
              </header>

              <div className="flex min-h-[120px] flex-1 flex-col gap-2 px-2.5 pb-3" role="list" aria-label={stage.name}>
                {list.length === 0 && (
                  <div className={cn('flex flex-1 flex-col items-center justify-center gap-1.5 rounded-[14px] border border-dashed px-3 py-8 text-center text-xs text-muted',
                    drag ? 'border-brand-teal/50' : 'border-line')}>
                    <InboxIcon className="h-5 w-5 opacity-60" aria-hidden="true" />
                    {drag ? t('col_empty_drop') : t('col_empty')}
                  </div>
                )}
                {list.map(deal => {
                  const isDragged = drag?.id === deal.id
                  return (
                    <div key={deal.id} role="listitem">
                      <DealCard
                        ref={el => { if (el) cardRefs.current.set(deal.id, el); else cardRefs.current.delete(deal.id) }}
                        data-crm-card={deal.id}
                        deal={deal}
                        stage={stage}
                        ghost={isDragged && drag?.mode === 'pointer'}
                        lifted={isDragged && drag?.mode === 'keyboard'}
                        tabIndex={0}
                        role="button"
                        aria-roledescription={t('card_role')}
                        aria-describedby={canEdit ? 'crm-dnd-help' : undefined}
                        aria-pressed={isDragged && drag?.mode === 'keyboard' ? true : undefined}
                        aria-label={t('card_aria', { title: deal.title, value: money(deal.value, deal.currency), stage: stage.name })}
                        onPointerDown={e => onCardPointerDown(e, deal.id)}
                        onKeyDown={e => onCardKeyDown(e, deal)}
                        onClick={() => { if (!suppressClick.current && !drag) onOpen(deal.id) }}
                        onContextMenu={e => { if (pending.current || drag) e.preventDefault() }}
                        className={cn(canEdit ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer', '[-webkit-touch-callout:none]')}
                      />
                    </div>
                  )
                })}
              </div>
            </section>
          )
        })}
      </div>

      {/* Won / Lost drop zones */}
      {drag?.mode === 'pointer' && typeof document !== 'undefined' && createPortal(
        <div className="pointer-events-none fixed inset-x-0 bottom-0 z-overlay flex justify-center p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <div className="pointer-events-auto grid w-full max-w-xl grid-cols-2 gap-3">
            {(['won', 'lost'] as const).map(z => (
              <div key={z} data-crm-zone={z}
                className={cn('flex h-16 items-center justify-center gap-2 rounded-panel border-2 border-dashed text-sm font-semibold shadow-dropdown backdrop-blur transition',
                  z === 'won' ? 'border-success/50 bg-success-bg/95 text-success' : 'border-danger/50 bg-danger-bg/95 text-danger',
                  drag.zone === z && 'scale-[1.03] border-solid')}>
                {z === 'won' ? <TrophyIcon className="h-5 w-5" aria-hidden="true" /> : <XCircleIcon className="h-5 w-5" aria-hidden="true" />}
                {z === 'won' ? t('drop_won') : t('drop_lost')}
              </div>
            ))}
          </div>
        </div>,
        document.body,
      )}

      {/* Floating card under the pointer */}
      {drag?.mode === 'pointer' && dragged && typeof document !== 'undefined' && createPortal(
        <div className="pointer-events-none fixed left-0 top-0 z-overlay" style={{ width: drag.w, transform: `translate3d(${drag.x - drag.offX}px, ${drag.y - drag.offY}px, 0)` }}>
          <DealCard deal={dragged} stage={stageById.get(dragged.stage_id)} overlay />
        </div>,
        document.body,
      )}
    </div>
  )
}
