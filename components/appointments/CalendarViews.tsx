// Calendar views of the appointments page: time grid (days or staff as
// columns), month grid and the mobile agenda list. All times in the business
// time zone.
import React, { useEffect, useMemo, useState } from 'react'
import { ExclamationTriangleIcon, CheckBadgeIcon, BanknotesIcon } from '@heroicons/react/20/solid'
import { cn } from '@/components/ui'
import type { Appt, Service, Staff } from './types'
import { dateKeyIn, wallMinutes, makeFormatters } from './time'

type Fmt = ReturnType<typeof makeFormatters>
const HOUR_PX = 56

export interface Column { key: string; dateKey: string; staffId?: string; noStaff?: boolean; label: React.ReactNode; sub?: React.ReactNode; today?: boolean }

const hexA = (hex: string | undefined, a: string) => (hex && /^#[0-9a-f]{6}$/i.test(hex) ? `${hex}${a}` : undefined)

/** Small markers: high risk, deposit, confirmed by customer. */
function Markers({ a }: { a: Appt }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-0.5">
      {a.risk_level === 'high' && ['pending', 'confirmed', 'pending_payment'].includes(a.status) && <ExclamationTriangleIcon className="h-3.5 w-3.5 text-danger" aria-hidden="true" />}
      {a.deposit_status === 'paid' && <BanknotesIcon className="h-3.5 w-3.5 text-success" aria-hidden="true" />}
      {a.customer_confirmed_at && <CheckBadgeIcon className="h-3.5 w-3.5 text-brand-teal" aria-hidden="true" />}
    </span>
  )
}

export function ApptChip({ a, service, staff, fmt, onClick, compact }: { a: Appt; service?: Service; staff?: Staff; fmt: Fmt; onClick: () => void; compact?: boolean }) {
  const color = service?.color || staff?.color || '#12B5BE'
  const off = a.status === 'cancelled' || a.status === 'no_show'
  return (
    <button
      type="button" onClick={onClick}
      className={cn('flex w-full min-w-0 items-center gap-1.5 rounded-lg border-s-[3px] px-1.5 py-1 text-start text-[11.5px] leading-tight text-ink transition hover:brightness-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-teal', off && 'opacity-55')}
      style={{ borderInlineStartColor: color, background: hexA(color, '1f') }}
    >
      <span className="tabular shrink-0 font-semibold">{fmt.time(a.starts_at)}</span>
      {!compact && <span className={cn('min-w-0 truncate', off && 'line-through')} dir="auto">{a.customer_name || (a.customer_phone ? `+${a.customer_phone}` : '')}</span>}
      <Markers a={a} />
    </button>
  )
}

/** Greedy lanes for overlapping blocks inside one column. */
function lanes(items: { id: string; s: number; e: number }[]) {
  const sorted = [...items].sort((a, b) => a.s - b.s || b.e - a.e)
  const out = new Map<string, { lane: number; of: number }>()
  let group: { id: string; s: number; e: number; lane: number }[] = []
  let groupEnd = -1
  const flush = () => { const of = Math.max(1, ...group.map(g => g.lane + 1)); group.forEach(g => out.set(g.id, { lane: g.lane, of })); group = [] }
  for (const it of sorted) {
    if (it.s >= groupEnd && group.length) flush()
    const used = new Set(group.filter(g => g.e > it.s).map(g => g.lane))
    let lane = 0
    while (used.has(lane)) lane++
    group.push({ ...it, lane })
    groupEnd = Math.max(groupEnd, it.e)
  }
  if (group.length) flush()
  return out
}

export function TimeGrid({ columns, appts, tz, fmt, services, staff, startHour, endHour, onSelect, onSlot, nowLabel }: {
  columns: Column[]; appts: Appt[]; tz: string; fmt: Fmt; services: Map<string, Service>; staff: Map<string, Staff>
  startHour: number; endHour: number; onSelect: (a: Appt) => void; onSlot?: (dateKey: string, minutes: number, staffId?: string) => void; nowLabel: string
}) {
  const hours = Array.from({ length: endHour - startHour }, (_, i) => startHour + i)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t) }, [])
  const todayKey = dateKeyIn(now, tz)
  const nowMin = wallMinutes(now, tz)

  const byCol = useMemo(() => columns.map(col => {
    const list = appts.filter(a => dateKeyIn(Date.parse(a.starts_at), tz) === col.dateKey && (col.noStaff ? !a.staff_id || !staff.has(a.staff_id) : !col.staffId || a.staff_id === col.staffId))
    const items = list.map(a => {
      const s = wallMinutes(a.starts_at, tz)
      const dur = Math.max(15, Math.round((Date.parse(a.ends_at) - Date.parse(a.starts_at)) / 60_000))
      return { a, s, e: s + dur }
    })
    const lane = lanes(items.map(i => ({ id: i.a.id, s: i.s, e: i.e })))
    return { col, items, lane }
  }), [columns, appts, tz, staff])

  return (
    <div className="overflow-x-auto">
      <div className="min-w-[640px]" style={{ minWidth: Math.max(640, 64 + columns.length * 120) }}>
        <div className="sticky top-0 z-[2] grid border-b border-line-soft bg-surface" style={{ gridTemplateColumns: `64px repeat(${columns.length}, minmax(0, 1fr))` }}>
          <div />
          {columns.map(c => (
            <div key={c.key} className={cn('flex flex-col items-center gap-0.5 border-s border-line-soft px-1 py-2.5 text-center', c.today && 'bg-chip/40')}>
              <span className="truncate text-xs font-medium text-muted">{c.sub}</span>
              <span className={cn('truncate text-sm font-semibold text-ink', c.today && 'text-brand-ink')}>{c.label}</span>
            </div>
          ))}
        </div>
        <div className="relative grid" style={{ gridTemplateColumns: `64px repeat(${columns.length}, minmax(0, 1fr))` }}>
          <div className="relative">
            {hours.map(h => (
              <div key={h} className="relative border-b border-transparent pe-2 text-end" style={{ height: HOUR_PX }}>
                <span className="tabular relative -top-2 text-[11px] text-muted">{h === startHour ? '' : fmt.hour(h)}</span>
              </div>
            ))}
          </div>
          {byCol.map(({ col, items, lane }) => (
            <div key={col.key} className={cn('relative border-s border-line-soft', col.today && 'bg-chip/20')} style={{ height: hours.length * HOUR_PX }}>
              {hours.map(h => (
                <button
                  key={h} type="button" tabIndex={-1} aria-hidden="true"
                  onClick={() => onSlot?.(col.dateKey, h * 60, col.staffId)}
                  className="block w-full border-b border-line-soft/70 transition hover:bg-surface-2"
                  style={{ height: HOUR_PX }}
                />
              ))}
              {col.dateKey === todayKey && nowMin >= startHour * 60 && nowMin <= endHour * 60 && (
                <div className="pointer-events-none absolute inset-x-0 z-[1] flex items-center" style={{ top: ((nowMin - startHour * 60) / 60) * HOUR_PX }} aria-label={nowLabel}>
                  <span className="-ms-1 h-2 w-2 rounded-full bg-danger" />
                  <span className="h-px flex-1 bg-danger" />
                </div>
              )}
              {items.map(({ a, s, e }) => {
                const top = Math.max(0, ((s - startHour * 60) / 60) * HOUR_PX)
                const height = Math.max(22, ((Math.min(e, endHour * 60) - Math.max(s, startHour * 60)) / 60) * HOUR_PX - 2)
                if (e <= startHour * 60 || s >= endHour * 60) return null
                const l = lane.get(a.id) || { lane: 0, of: 1 }
                const svc = a.service_id ? services.get(a.service_id) : undefined
                const st = a.staff_id ? staff.get(a.staff_id) : undefined
                const color = svc?.color || st?.color || '#12B5BE'
                const off = a.status === 'cancelled' || a.status === 'no_show'
                return (
                  <button
                    key={a.id} type="button" onClick={() => onSelect(a)}
                    className={cn('absolute z-[1] overflow-hidden rounded-lg border-s-[3px] px-1.5 py-1 text-start shadow-sm ring-1 ring-black/5 transition hover:z-[3] hover:shadow-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-teal', off && 'opacity-50', a.status === 'pending_payment' && 'border-dashed')}
                    style={{
                      top, height, insetInlineStart: `calc(${(l.lane / l.of) * 100}% + 2px)`, width: `calc(${100 / l.of}% - 4px)`,
                      borderInlineStartColor: color, background: `linear-gradient(0deg, ${hexA(color, '24')}, ${hexA(color, '24')}), rgb(var(--surface))`,
                    }}
                  >
                    <span className="flex items-center gap-1">
                      <span className={cn('min-w-0 flex-1 truncate text-[12px] font-semibold text-ink', off && 'line-through')} dir="auto">{a.customer_name || (a.customer_phone ? `+${a.customer_phone}` : '—')}</span>
                      <Markers a={a} />
                    </span>
                    {height > 34 && <span className="block truncate text-[11px] text-body">{fmt.time(a.starts_at)} · {svc?.name || ''}</span>}
                    {height > 52 && st && !col.staffId && <span className="block truncate text-[11px] text-muted" dir="auto">{st.name}</span>}
                  </button>
                )
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

export function MonthGrid({ days, monthKey, appts, tz, fmt, services, staff, onSelect, onDay, moreLabel }: {
  days: string[]; monthKey: string; appts: Appt[]; tz: string; fmt: Fmt; services: Map<string, Service>; staff: Map<string, Staff>
  onSelect: (a: Appt) => void; onDay: (k: string) => void; moreLabel: (n: number) => string
}) {
  const today = dateKeyIn(Date.now(), tz)
  const byDay = useMemo(() => {
    const m = new Map<string, Appt[]>()
    for (const a of appts) { const k = dateKeyIn(Date.parse(a.starts_at), tz); m.set(k, [...(m.get(k) || []), a]) }
    return m
  }, [appts, tz])
  return (
    <div>
      <div className="grid grid-cols-7 border-b border-line-soft">
        {days.slice(0, 7).map(k => <div key={k} className="truncate px-2 py-2 text-center text-xs font-medium text-muted">{fmt.dayShort(k)}</div>)}
      </div>
      <div className="grid grid-cols-7">
        {days.map(k => {
          const list = (byDay.get(k) || []).sort((a, b) => a.starts_at.localeCompare(b.starts_at))
          const inMonth = k.slice(0, 7) === monthKey.slice(0, 7)
          return (
            <div key={k} className={cn('min-h-[92px] border-b border-s border-line-soft p-1.5 first:border-s-0 sm:min-h-[118px] [&:nth-child(7n+1)]:border-s-0', !inMonth && 'bg-surface-2/60')}>
              <button type="button" onClick={() => onDay(k)}
                className={cn('tabular mb-1 flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold transition hover:bg-surface-3', k === today ? 'bg-brand-gradient text-[#04282C]' : inMonth ? 'text-ink' : 'text-muted')}>
                {fmt.dayNum(k)}
              </button>
              <div className="hidden flex-col gap-1 sm:flex">
                {list.slice(0, 3).map(a => <ApptChip key={a.id} a={a} fmt={fmt} onClick={() => onSelect(a)} service={a.service_id ? services.get(a.service_id) : undefined} staff={a.staff_id ? staff.get(a.staff_id) : undefined} />)}
                {list.length > 3 && <button type="button" onClick={() => onDay(k)} className="px-1 text-start text-[11px] font-medium text-link hover:text-link-hover">{moreLabel(list.length - 3)}</button>}
              </div>
              {list.length > 0 && (
                <button type="button" onClick={() => onDay(k)} className="flex flex-wrap gap-0.5 sm:hidden" aria-label={moreLabel(list.length)}>
                  {list.slice(0, 6).map(a => <span key={a.id} className="h-1.5 w-1.5 rounded-full" style={{ background: (a.service_id && services.get(a.service_id)?.color) || '#12B5BE' }} />)}
                </button>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export function AgendaList({ days, appts, tz, fmt, services, staff, onSelect, emptyLabel, statusLabel }: {
  days: string[]; appts: Appt[]; tz: string; fmt: Fmt; services: Map<string, Service>; staff: Map<string, Staff>
  onSelect: (a: Appt) => void; emptyLabel: string; statusLabel: (s: string) => string
}) {
  const today = dateKeyIn(Date.now(), tz)
  return (
    <ul className="divide-y divide-line-soft">
      {days.map(k => {
        const list = appts.filter(a => dateKeyIn(Date.parse(a.starts_at), tz) === k).sort((a, b) => a.starts_at.localeCompare(b.starts_at))
        return (
          <li key={k} className="px-4 py-3">
            <p className={cn('mb-2 text-xs font-semibold uppercase tracking-wide', k === today ? 'text-brand-ink' : 'text-muted')}>{fmt.dayLong(k)}</p>
            {list.length === 0 ? <p className="text-sm text-muted">{emptyLabel}</p> : (
              <div className="flex flex-col gap-2">
                {list.map(a => {
                  const svc = a.service_id ? services.get(a.service_id) : undefined
                  const st = a.staff_id ? staff.get(a.staff_id) : undefined
                  const off = a.status === 'cancelled' || a.status === 'no_show'
                  return (
                    <button key={a.id} type="button" onClick={() => onSelect(a)}
                      className={cn('flex items-stretch gap-3 rounded-xl border border-line-soft bg-surface p-2.5 text-start transition hover:border-line hover:bg-surface-2', off && 'opacity-60')}>
                      <span className="w-1 shrink-0 rounded-full" style={{ background: svc?.color || st?.color || '#12B5BE' }} />
                      <span className="tabular w-12 shrink-0 text-sm font-semibold text-ink">{fmt.time(a.starts_at)}</span>
                      <span className="min-w-0 flex-1">
                        <span className={cn('flex items-center gap-1 truncate text-sm font-semibold text-ink', off && 'line-through')}>{a.customer_name || `+${a.customer_phone || ''}`}<Markers a={a} /></span>
                        <span className="block truncate text-xs text-muted">{[svc?.name, st?.name, statusLabel(a.status)].filter(Boolean).join(' · ')}</span>
                      </span>
                    </button>
                  )
                })}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
