// Step palette: drag a step onto the canvas, or tap it to add it after the
// selected step (keyboard and touch friendly).
import { useMemo, useState } from 'react'
import { MagnifyingGlassIcon } from '@heroicons/react/24/outline'
import { cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import { listNodeTypes, PALETTE_GROUPS } from '@/lib/journeys/registry'
import messages from '@/locales/dashboard/journeys/nodes'
import builderMsgs from '@/locales/dashboard/journeys/builder'
import { FALLBACK_ICON, GROUP_ACCENT, NODE_ICON, typeLabel } from '../nodeMeta'
import { DRAG_MIME } from './JourneyCanvas'

export function Palette({ hasTrigger, adapters, onAdd, className }: { hasTrigger: boolean; adapters: string[]; onAdd: (type: string) => void; className?: string }) {
  const { t, lang } = useT(messages)
  const { t: tb } = useT(builderMsgs)
  const [q, setQ] = useState('')
  const groups = useMemo(() => {
    const query = q.trim().toLowerCase()
    return PALETTE_GROUPS.map(g => ({
      g,
      items: listNodeTypes().filter(d => d.group === g && (!query || typeLabel(d.type, t, lang).toLowerCase().includes(query))),
    })).filter(x => x.items.length)
  }, [q, t, lang])
  return (
    <div className={cn('flex h-full flex-col', className)}>
      <div className="border-b border-line-soft p-3">
        <label className="relative block">
          <span className="sr-only">{tb('palette_search')}</span>
          <MagnifyingGlassIcon className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder={tb('palette_search')}
            className="h-9 w-full rounded-btn border border-line bg-surface ps-9 pe-3 text-[13px] text-ink placeholder:text-muted focus:border-brand-teal focus:outline-none focus:ring-4 focus:ring-brand-teal/15" />
        </label>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-3">
        {groups.map(({ g, items }) => (
          <section key={g}>
            <h3 className="mb-1.5 px-1 text-2xs font-semibold uppercase tracking-wide text-muted">{t(`group_${g}`)}</h3>
            <ul className="space-y-1">
              {items.map(d => {
                const Icon = NODE_ICON[d.type] || FALLBACK_ICON
                const disabled = d.kind === 'trigger' && hasTrigger
                const later = !!d.adapter && !adapters.includes(d.adapter)
                return (
                  <li key={d.type}>
                    <button type="button" disabled={disabled} draggable={!disabled}
                      onDragStart={e => { e.dataTransfer.setData(DRAG_MIME, d.type); e.dataTransfer.effectAllowed = 'move' }}
                      onClick={() => onAdd(d.type)}
                      title={disabled ? tb('palette_one_trigger') : tb('palette_hint')}
                      className="flex w-full cursor-grab items-center gap-2.5 rounded-xl border border-transparent px-2 py-1.5 text-start text-[13px] text-ink transition hover:border-line hover:bg-surface-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-teal active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-45">
                      <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-lg', GROUP_ACCENT[g].tile)}><Icon className="h-4 w-4" aria-hidden="true" /></span>
                      <span className="min-w-0 flex-1 truncate">{typeLabel(d.type, t, lang)}</span>
                      {later && <span className="shrink-0 rounded-full bg-surface-3 px-1.5 py-0.5 text-2xs text-muted">{tb('palette_soon')}</span>}
                    </button>
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
        {!groups.length && <p className="px-1 py-6 text-center text-xs text-muted">{tb('palette_none')}</p>}
      </div>
    </div>
  )
}
