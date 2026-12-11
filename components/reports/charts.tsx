// Report charts: a categorical palette validated for colour-blind safety on
// both surfaces (light #FFFFFF, dark #062A2E — 6 slots, ΔE ≥ 8 between
// neighbours; a 7th series folds into "Other"), horizontal bars, columns and a
// funnel. Plain HTML/SVG, no dependencies. Values always print in text inks.
import React, { useEffect, useId, useRef, useState } from 'react'
import { cn, Donut } from '@/components/ui'

export const PALETTE_LIGHT = ['#0E9AA2', '#F47230', '#257DE0', '#F2A600', '#6A4CE2', '#EE7FAC'] as const
export const PALETTE_DARK = ['#14B3BC', '#E76624', '#338CED', '#D28E05', '#9887EF', '#E24D8B'] as const
export const OTHER = { light: '#9AA5A4', dark: '#5B6E70' }
export const MAX_SERIES = 6

/** Current theme (follows the <html class="dark"> toggle). */
export function useIsDark(): boolean {
  const [dark, setDark] = useState(false)
  useEffect(() => {
    const root = document.documentElement
    const read = () => setDark(root.classList.contains('dark') || root.getAttribute('data-theme') === 'dark')
    read()
    const mo = new MutationObserver(read)
    mo.observe(root, { attributes: true, attributeFilter: ['class', 'data-theme'] })
    return () => mo.disconnect()
  }, [])
  return dark
}

export function usePalette() {
  const dark = useIsDark()
  return { colors: dark ? PALETTE_DARK : PALETTE_LIGHT, other: dark ? OTHER.dark : OTHER.light, dark, previous: dark ? '#6F8A8C' : '#A9B6B5' }
}

/** Keeps the first 5 items and folds the rest into one "Other" item when there are more than 6. */
export function foldOther<T extends { label: string; value: number }>(items: T[], otherLabel: string): (T | { label: string; value: number; other: true })[] {
  if (items.length <= MAX_SERIES) return items
  const head = items.slice(0, MAX_SERIES - 1)
  const rest = items.slice(MAX_SERIES - 1).reduce((s, x) => s + x.value, 0)
  return [...head, { label: otherLabel, value: rest, other: true }]
}

/* ── Horizontal bars (ranked lists, breakdowns) ───────────────────────────── */

export interface HBarItem { key: string; label: React.ReactNode; value: number; display: string; sub?: React.ReactNode; color?: string }

export function HBars({ items, ranked, className, ariaLabel, color }: { items: HBarItem[]; ranked?: boolean; className?: string; ariaLabel?: string; color?: string }) {
  const { colors } = usePalette()
  const max = Math.max(1, ...items.map(i => Math.abs(i.value)))
  return (
    <ol className={cn('flex flex-col gap-3', className)} aria-label={ariaLabel}>
      {items.map((it, i) => (
        <li key={it.key} className="group">
          <div className="mb-1.5 flex items-baseline justify-between gap-3">
            <div className="flex min-w-0 items-baseline gap-2">
              {ranked && <span className="tabular w-5 shrink-0 text-xs font-semibold text-muted">{i + 1}</span>}
              <span className="truncate text-sm font-medium text-ink" title={typeof it.label === 'string' ? it.label : undefined}>{it.label}</span>
              {it.sub && <span className="hidden shrink-0 text-xs text-muted sm:inline">{it.sub}</span>}
            </div>
            <span className="tabular shrink-0 text-sm font-semibold text-ink">{it.display}</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-track">
            <div className="h-full rounded-full transition-[width,opacity] duration-500 group-hover:opacity-80"
              style={{ width: `${Math.max(2, (Math.abs(it.value) / max) * 100)}%`, background: it.color || color || colors[0] }} />
          </div>
        </li>
      ))}
    </ol>
  )
}

/* ── Columns (values per period / month) ──────────────────────────────────── */

export interface Column { key: string; label: string; value: number; display: string; prev?: number | null; prevDisplay?: string }

/**
 * Vertical columns with a hover / focus tooltip. An optional previous value is
 * drawn as a thin outlined column behind (never a second axis).
 */
export function Columns({ cols, height = 200, ariaLabel, currentLabel, previousLabel }: { cols: Column[]; height?: number; ariaLabel: string; currentLabel?: string; previousLabel?: string }) {
  const { colors, previous } = usePalette()
  const [hover, setHover] = useState<number | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const [boxW, setBoxW] = useState(800)
  useEffect(() => {
    const el = boxRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([e]) => setBoxW(e.contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const max = Math.max(1, ...cols.flatMap(c => [c.value, c.prev ?? 0]))
  // About one axis label per 90px so labels never collide.
  const step = Math.max(1, Math.ceil(cols.length / Math.max(2, Math.floor(boxW / 90))))
  const hasPrev = cols.some(c => c.prev !== undefined && c.prev !== null)
  return (
    <div className="w-full" dir="ltr" ref={boxRef}>
      {hasPrev && currentLabel && previousLabel && (
        <ul className="mb-3 flex flex-wrap justify-end gap-4 text-[13px] text-muted" dir="auto">
          <li className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: colors[0] }} aria-hidden="true" />{currentLabel}</li>
          <li className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-[3px] border-2" style={{ borderColor: previous }} aria-hidden="true" />{previousLabel}</li>
        </ul>
      )}
      <div className="relative flex items-end gap-[3px] border-b border-line" style={{ height }} role="img" aria-label={ariaLabel} onMouseLeave={() => setHover(null)}>
        {cols.map((c, i) => (
          <div key={c.key} className="relative flex h-full min-w-0 flex-1 items-end justify-center outline-none"
            tabIndex={0} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}>
            {hasPrev && c.prev !== null && c.prev !== undefined && (
              <div className="absolute bottom-0 w-full rounded-t-[4px] border-2 border-b-0" style={{ height: `${(c.prev / max) * 100}%`, borderColor: previous }} aria-hidden="true" />
            )}
            <div className={cn('relative w-[70%] max-w-[36px] rounded-t-[4px] transition-opacity', hover !== null && hover !== i && 'opacity-60')}
              style={{ height: `${Math.max(c.value > 0 ? 1.5 : 0, (c.value / max) * 100)}%`, background: colors[0] }} aria-hidden="true" />
          </div>
        ))}
        {hover !== null && cols[hover] && (
          <div className={cn('pointer-events-none absolute top-1 z-10 min-w-[120px] rounded-xl border border-line bg-surface px-3 py-2 text-xs shadow-dropdown', hover / cols.length > 0.6 ? '-translate-x-full' : '')}
            style={{ left: `${((hover + 0.5) / cols.length) * 100}%` }} dir="auto">
            <div className="mb-1 font-medium text-ink">{cols[hover].label}</div>
            <div className="flex items-center justify-between gap-3"><span className="text-muted">{currentLabel || ''}</span><span className="tabular font-semibold text-ink">{cols[hover].display}</span></div>
            {hasPrev && cols[hover].prevDisplay && <div className="flex items-center justify-between gap-3"><span className="text-muted">{previousLabel || ''}</span><span className="tabular text-ink">{cols[hover].prevDisplay}</span></div>}
          </div>
        )}
      </div>
      <div className="relative mt-2 h-4 text-2xs text-muted" aria-hidden="true">
        {cols.map((c, i) => (i % step === 0 || i === cols.length - 1) && !(i !== cols.length - 1 && cols.length - 1 - i < step * 0.6) ? (
          <span key={c.key} className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: `${((i + 0.5) / cols.length) * 100}%` }}>{c.label}</span>
        ) : null)}
      </div>
      <table className="sr-only">
        <caption>{ariaLabel}</caption>
        <tbody>{cols.map(c => <tr key={c.key}><th scope="row">{c.label}</th><td>{c.display}</td>{hasPrev && <td>{c.prevDisplay ?? ''}</td>}</tr>)}</tbody>
      </table>
    </div>
  )
}

/* ── Funnel (stage conversion) ────────────────────────────────────────────── */

export interface FunnelStepView { key: string; label: string; value: number; display: string; conversion: string | null }

export function Funnel({ steps, ariaLabel, conversionLabel, compact }: { steps: FunnelStepView[]; ariaLabel: string; conversionLabel: (pct: string) => string; compact?: boolean }) {
  const { colors, dark } = usePalette()
  // "Won" is the outcome, drawn in the status green (with its label, never colour alone).
  const success = dark ? '#0AAC23' : '#008A17'
  const max = Math.max(1, ...steps.map(s => s.value))
  return (
    <ol className={cn('flex flex-col', compact ? 'gap-2' : 'gap-1')} aria-label={ariaLabel}>
      {steps.map((s, i) => (
        <li key={s.key}>
          <div className="flex items-center gap-3">
            <span className={cn('shrink-0 truncate font-medium text-ink', compact ? 'w-24 text-xs sm:w-28' : 'w-28 text-sm sm:w-36')} title={s.label}>{s.label}</span>
            <div className={cn('flex flex-1 items-center justify-center rounded-[6px] bg-track/60', compact ? 'h-5' : 'h-8')}>
              <div className="h-full rounded-[6px] transition-[width] duration-500"
                style={{ width: `${Math.max(4, (s.value / max) * 100)}%`, background: s.key === '__won' ? success : colors[0] }} aria-hidden="true" />
            </div>
            <span className={cn('tabular shrink-0 text-end font-semibold text-ink', compact ? 'w-24 text-xs' : 'w-14 text-sm')}>
              {s.display}
              {compact && s.conversion !== null && i < steps.length - 1 && <span className="ms-1.5 font-normal text-muted">↓ {s.conversion}</span>}
            </span>
          </div>
          {!compact && s.conversion !== null && i < steps.length - 1 && (
            <p className="my-0.5 ps-[7.75rem] text-2xs text-muted sm:ps-[9.75rem]">↓ {conversionLabel(s.conversion)}</p>
          )}
        </li>
      ))}
    </ol>
  )
}

/* ── Pie (Donut with the validated palette, ≤ 6 slices) ────────────────────── */

export function Pie({ items, otherLabel, centerLabel, centerSub, format, ariaLabel, size = 132 }: {
  items: { label: string; value: number }[]; otherLabel: string; centerLabel?: React.ReactNode; centerSub?: React.ReactNode
  format: (v: number, pct: number) => string; ariaLabel?: string; size?: number
}) {
  const { colors, other } = usePalette()
  const segs = foldOther(items.filter(i => i.value > 0), otherLabel).map((s, i) => ({ label: s.label, value: s.value, color: 'other' in s ? other : colors[i] }))
  const id = useId()
  return <Donut key={id} legend="side" size={size} thickness={6} segments={segs} centerLabel={centerLabel} centerSub={centerSub} ariaLabel={ariaLabel} formatValue={(s, pct) => format(s.value, pct)} />
}
