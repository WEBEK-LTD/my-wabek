import React, { useCallback, useLayoutEffect, useState } from 'react'
import { Portal } from '@headlessui/react'
import { cn } from './utils'

/* useLayoutEffect warns during SSR; floating panels only render in the browser. */
const useIsoLayoutEffect = typeof window === 'undefined' ? () => undefined : useLayoutEffect

export type FloatAlign = 'start' | 'end'
export type FloatPlacement = 'bottom' | 'top'

/**
 * Fixed position of a floating panel next to its anchor. Panels render in a
 * portal, so cards, tables and modal bodies with `overflow` never clip them.
 * Opens below (or above when there is more room there), aligns to the
 * anchor's logical start / end (RTL aware), stays inside the viewport,
 * scrolls when taller than the room left, and follows scrolling / resizing.
 */
export function useFloatingPosition(
  open: boolean,
  anchor: React.RefObject<HTMLElement>,
  /** The panel element itself (keep it in state via a callback ref): it mounts
   *  inside a portal after the first render, and the position must be measured
   *  again once it exists. */
  panel: HTMLElement | null,
  { align = 'start', placement = 'bottom', matchWidth = false, gap = 8 }: { align?: FloatAlign; placement?: FloatPlacement; matchWidth?: boolean; gap?: number } = {},
): React.CSSProperties {
  const [pos, setPos] = useState<React.CSSProperties>({ position: 'fixed', top: 0, left: 0, visibility: 'hidden' })
  const update = useCallback(() => {
    const a = anchor.current, p = panel
    if (!a || !p) return
    const r = a.getBoundingClientRect()
    const vw = window.innerWidth, vh = window.innerHeight, margin = 8
    const rtl = getComputedStyle(a).direction === 'rtl'
    const w = matchWidth ? r.width : p.offsetWidth
    const h = p.scrollHeight
    // Logical end = right edge in LTR, left edge in RTL.
    const alignRight = (align === 'end') !== rtl
    let left = alignRight ? r.right - w : r.left
    left = Math.max(margin, Math.min(left, vw - w - margin))
    const below = vh - r.bottom - gap - margin, above = r.top - gap - margin
    const up = placement === 'top' ? (above >= Math.min(h, 160) || above > below) : (below < h && above > below)
    const room = Math.max(120, up ? above : below)
    const height = Math.min(h, room)
    const top = up ? r.top - gap - height : r.bottom + gap
    setPos({
      position: 'fixed', top, left, ...(matchWidth ? { width: w } : {}),
      maxHeight: room, overflowY: h > room ? 'auto' : undefined, visibility: 'visible', transformOrigin: up ? 'bottom' : 'top',
    })
  }, [anchor, panel, align, placement, matchWidth, gap])
  useIsoLayoutEffect(() => {
    if (!open) return
    update()
    const onMove = () => update()
    // Content can change size after open (search results): follow it.
    const ro = typeof ResizeObserver !== 'undefined' && panel ? new ResizeObserver(onMove) : null
    if (ro && panel) ro.observe(panel)
    window.addEventListener('resize', onMove)
    window.addEventListener('scroll', onMove, true)
    return () => { ro?.disconnect(); window.removeEventListener('resize', onMove); window.removeEventListener('scroll', onMove, true) }
  }, [open, update, panel])
  return pos
}

type FloatingProps = React.HTMLAttributes<HTMLElement> & {
  open: boolean
  /** The element the panel is placed next to (usually the input or its wrapper). */
  anchor: React.RefObject<HTMLElement>
  align?: FloatAlign
  placement?: FloatPlacement
  /** Same width as the anchor (comboboxes / suggestion lists). */
  matchWidth?: boolean
  gap?: number
  as?: 'div' | 'ul'
}

/**
 * A positioned panel in a portal: suggestion lists, pickers and small
 * popovers that must not be clipped by a scrolling container.
 *
 *   const wrap = useRef<HTMLDivElement>(null)
 *   <div ref={wrap}><input … /></div>
 *   <Floating open={open} anchor={wrap} matchWidth as="ul" role="listbox" className="rounded-card border …">…</Floating>
 */
export const Floating = React.forwardRef<HTMLElement, FloatingProps>(function Floating(
  { open, anchor, align, placement, matchWidth, gap, as = 'div', className, style, children, ...rest }, ref,
) {
  const [panel, setPanel] = useState<HTMLElement | null>(null)
  const pos = useFloatingPosition(open, anchor, panel, { align, placement, matchWidth, gap })
  const setRef = useCallback((el: HTMLElement | null) => {
    setPanel(el)
    if (typeof ref === 'function') ref(el)
    else if (ref) (ref as React.MutableRefObject<HTMLElement | null>).current = el
  }, [ref])
  if (!open) return null
  const dir = anchor.current ? getComputedStyle(anchor.current).direction : undefined
  const Tag = as as React.ElementType
  return (
    <Portal>
      <Tag ref={setRef} dir={dir} style={{ ...pos, ...style }} className={cn('z-[65] text-start', className)} {...rest}>
        {children}
      </Tag>
    </Portal>
  )
})
