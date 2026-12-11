import React, { useMemo, useState } from 'react'
import { CheckIcon, ChevronDownIcon, ExclamationTriangleIcon, MinusIcon } from '@heroicons/react/24/outline'
import { Button, Skeleton } from '@/components/ui'
import { cn } from '@/components/ui/utils'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/public/pricing-crm'
import { formatPrice, num, type PublicPlan } from '@/components/marketing/plans'
import { buildCompare, formatCell, planHighlights, type Cell, type CompareGroup } from '@/lib/pricing/compare'

type Key = keyof typeof messages.en

/** Groups open on first render; the rest start collapsed (Expand all opens them). */
const OPEN_BY_DEFAULT = 3

function usePricingT() {
  const { t: tk, fmtNumber } = useT(messages)
  const t = (k: string, vars?: Record<string, string | number>) => tk(k as Key, vars)
  const text = { unlimited: t('unlimited'), perMonth: t('per_month'), perDay: t('per_day'), perCart: t('per_cart'), gb: t('gb'), mb: t('mb') }
  const cellText = (c: Cell) => formatCell(c, text, n => fmtNumber(n))
  return { t, cellText }
}

function CellView({ cell, t, text, featured }: { cell: Cell; t: (k: string) => string; text: string; featured?: boolean }) {
  if (cell.kind === 'yes') {
    return (
      <span className={cn('inline-flex h-7 w-7 items-center justify-center rounded-full', featured ? 'bg-brand-ink text-surface' : 'bg-chip text-chip-ink')}>
        <CheckIcon className="h-4 w-4" strokeWidth={2.6} aria-hidden="true" />
        <span className="sr-only">{t('included')}</span>
      </span>
    )
  }
  if (cell.kind === 'no') {
    return (
      <span className="inline-flex h-7 w-7 items-center justify-center text-line-strong">
        <MinusIcon className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
        <span className="sr-only">{t('not_included')}</span>
      </span>
    )
  }
  return (
    <bdi className={cn('tabular text-sm', cell.kind === 'unlimited' ? 'font-semibold text-brand-ink' : 'font-medium text-ink')}>{text}</bdi>
  )
}

/** Skeleton shown while the plans load. */
export function CompareSkeleton() {
  const { t } = usePricingT()
  return (
    <div className="rounded-card border border-line bg-surface p-5 shadow-card sm:p-6" aria-busy="true">
      <span className="sr-only" role="status">{t('loading')}</span>
      <div className="grid grid-cols-[1.4fr_repeat(4,1fr)] gap-4 border-b border-line-soft pb-5 max-md:grid-cols-4">
        <Skeleton className="h-5 w-28 max-md:hidden" />
        {[0, 1, 2, 3].map(i => <Skeleton key={i} className="mx-auto h-9 w-20" />)}
      </div>
      {[0, 1, 2].map(g => (
        <div key={g} className="flex flex-col gap-3 border-b border-line-soft py-5 last:border-0">
          <Skeleton className="h-4 w-40" />
          <Skeleton lines={3} />
        </div>
      ))}
    </div>
  )
}

/** Error card for the comparison (plans could not be loaded); the cards above keep the fallback catalogue. */
export function CompareError({ onRetry }: { onRetry: () => void }) {
  const { t } = usePricingT()
  return (
    <div role="alert" className="flex flex-col items-center gap-3 rounded-card border border-line bg-surface px-6 py-10 text-center shadow-card">
      <span className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-warning-bg text-warning">
        <ExclamationTriangleIcon className="h-6 w-6" aria-hidden="true" />
      </span>
      <p className="text-base font-semibold text-ink">{t('error_title')}</p>
      <p className="max-w-md text-sm text-muted">{t('error_sub')}</p>
      <Button variant="secondary" onClick={onRetry} className="mt-2">{t('retry')}</Button>
    </div>
  )
}

/**
 * CompareGroups — grouped plan comparison built from the live plan columns
 * (lib/pricing/compare.ts). Desktop: one table, sticky plan header, collapsible
 * groups. Below md: plan switcher + one column of values, same groups.
 */
export function CompareGroups({ plans, caption }: { plans: PublicPlan[]; caption: string }) {
  const { t, cellText } = usePricingT()
  const groups = useMemo(() => buildCompare(plans), [plans])
  const [open, setOpen] = useState<Set<string>>(() => new Set(groups.slice(0, OPEN_BY_DEFAULT).map(g => g.id)))
  const popular = plans.findIndex(p => p.is_popular)
  const [active, setActive] = useState(() => (popular >= 0 ? popular : Math.min(1, plans.length - 1)))
  if (!groups.length) return null

  const allOpen = groups.every(g => open.has(g.id))
  const toggleAll = () => setOpen(allOpen ? new Set() : new Set(groups.map(g => g.id)))
  const toggle = (id: string) => setOpen(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const sel = Math.min(active, plans.length - 1)

  const priceOf = (p: PublicPlan) => {
    const m = num(p.price_monthly)
    return m > 0 ? formatPrice(m) : null
  }

  const toolbar = (
    <button
      type="button"
      onClick={toggleAll}
      className="inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1.5 text-xs font-semibold text-body transition-colors hover:border-line-strong hover:text-ink"
    >
      <ChevronDownIcon className={cn('h-3.5 w-3.5 transition-transform', allOpen && 'rotate-180')} strokeWidth={2.4} aria-hidden="true" />
      {allOpen ? t('collapse_all') : t('expand_all')}
    </button>
  )

  const groupButton = (g: CompareGroup, extra?: string) => {
    const isOpen = open.has(g.id)
    return (
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={`cmp-${g.id}${extra || ''}`}
        onClick={() => toggle(g.id)}
        className="flex w-full items-center gap-3 px-5 py-3.5 text-start"
      >
        <span className={cn('inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface text-muted ring-1 ring-line transition-transform', !isOpen && '-rotate-90 rtl:rotate-90')}>
          <ChevronDownIcon className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
        </span>
        <span className="text-sm font-semibold text-ink">{t(`group_${g.id}`)}</span>
        <span className="text-xs text-muted">{t('rows_count', { n: g.rows.length })}</span>
      </button>
    )
  }

  return (
    <div>
      {/* ── Desktop / tablet: one table ───────────────────────────── */}
      <div className="hidden md:block">
        <div className="mb-3 flex justify-end">{toolbar}</div>
        <div className="rounded-card border border-line bg-surface shadow-card">
          <table className="w-full table-fixed border-separate border-spacing-0 text-sm">
            <caption className="sr-only">{caption}</caption>
            <colgroup>
              <col className="w-[34%]" />
              {plans.map(p => <col key={p.id} />)}
            </colgroup>
            <thead>
              <tr>
                <th scope="col" className="sticky top-[76px] z-20 rounded-ss-card border-b border-line bg-surface/95 px-5 py-4 text-start align-bottom backdrop-blur-md">
                  <span className="text-xs font-semibold uppercase tracking-wide text-muted">{t('feature')}</span>
                </th>
                {plans.map((p, i) => (
                  <th
                    key={p.id}
                    scope="col"
                    className={cn(
                      'sticky top-[76px] z-20 border-b border-line px-3 py-4 text-center align-bottom backdrop-blur-md',
                      i === plans.length - 1 && 'rounded-se-card',
                      p.is_popular ? 'bg-chip/90' : 'bg-surface/95',
                    )}
                  >
                    <span className="flex flex-col items-center gap-0.5">
                      <span className={cn('text-[15px] font-semibold', p.is_popular ? 'text-chip-ink' : 'text-ink')} dir="auto">{p.name}</span>
                      <span className="tabular text-xs font-medium text-muted" dir="ltr">{priceOf(p) ?? '$0'}</span>
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            {groups.map((g, gi) => {
              const isOpen = open.has(g.id)
              const last = gi === groups.length - 1
              return (
                <tbody key={g.id}>
                  <tr>
                    <th scope="colgroup" colSpan={plans.length + 1} className={cn('border-b border-line-soft bg-surface-2 p-0 font-normal', last && !isOpen && 'rounded-b-card')}>
                      {groupButton(g)}
                    </th>
                  </tr>
                  {isOpen && g.rows.map((r, ri) => {
                    const lastRow = last && ri === g.rows.length - 1
                    return (
                      <tr key={r.id} id={ri === 0 ? `cmp-${g.id}` : undefined} className="group/row">
                        <th scope="row" className={cn('border-b border-line-soft px-5 py-3 text-start font-medium text-body transition-colors group-hover/row:bg-surface-2/60', lastRow && 'rounded-es-card border-b-0')}>
                          <span dir="auto">{t(`row_${r.id}`)}</span>
                        </th>
                        {r.cells.map((c, ci) => (
                          <td
                            key={ci}
                            className={cn(
                              'border-b border-line-soft px-3 py-3 text-center transition-colors group-hover/row:bg-surface-2/60',
                              plans[ci]?.is_popular && 'bg-chip/25',
                              lastRow && 'border-b-0',
                              lastRow && ci === r.cells.length - 1 && 'rounded-ee-card',
                            )}
                          >
                            <CellView cell={c} t={t} text={cellText(c)} featured={!!plans[ci]?.is_popular} />
                          </td>
                        ))}
                      </tr>
                    )
                  })}
                </tbody>
              )
            })}
          </table>
        </div>
      </div>

      {/* ── Mobile: plan switcher + single column ─────────────────── */}
      <div className="md:hidden">
        <div className="sticky top-[76px] z-20 -mx-4 bg-canvas/95 px-4 pb-3 pt-2 backdrop-blur-md">
          <div role="tablist" aria-label={t('choose_plan')} className="grid gap-1 rounded-2xl border border-line bg-surface p-1 shadow-card" style={{ gridTemplateColumns: `repeat(${plans.length}, minmax(0, 1fr))` }}>
            {plans.map((p, i) => (
              <button
                key={p.id}
                type="button"
                role="tab"
                id={`cmp-tab-${i}`}
                aria-selected={i === sel}
                aria-controls="cmp-mobile-panel"
                onClick={() => setActive(i)}
                className={cn(
                  'flex min-w-0 flex-col items-center rounded-xl px-1 py-2 transition-colors',
                  i === sel ? 'bg-brand-gradient text-[#04282C] shadow-sm' : 'text-body hover:bg-surface-2',
                )}
              >
                <span className="w-full truncate text-center text-[13px] font-semibold" dir="auto">{p.name}</span>
                <span className={cn('tabular text-[11px]', i === sel ? 'text-[#04282C]/70' : 'text-muted')} dir="ltr">{priceOf(p) ?? '$0'}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="mb-3 mt-1 flex justify-end">{toolbar}</div>
        <div id="cmp-mobile-panel" role="tabpanel" aria-labelledby={`cmp-tab-${sel}`} className="flex flex-col gap-3">
          {groups.map(g => {
            const isOpen = open.has(g.id)
            const included = g.rows.filter(r => r.cells[sel]?.kind !== 'no').length
            return (
              <section key={g.id} className="overflow-hidden rounded-2xl border border-line bg-surface shadow-card">
                <div className={cn('bg-surface-2', isOpen && 'border-b border-line-soft')}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={`cmp-${g.id}-m`}
                    onClick={() => toggle(g.id)}
                    className="flex w-full items-center gap-3 px-4 py-3.5 text-start"
                  >
                    <span className={cn('inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-surface text-muted ring-1 ring-line transition-transform', !isOpen && '-rotate-90 rtl:rotate-90')}>
                      <ChevronDownIcon className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1 text-sm font-semibold text-ink">{t(`group_${g.id}`)}</span>
                    <span className="tabular shrink-0 rounded-full bg-surface px-2 py-0.5 text-xs font-semibold text-muted ring-1 ring-line" dir="ltr">{included}/{g.rows.length}</span>
                  </button>
                </div>
                {isOpen && (
                  <dl id={`cmp-${g.id}-m`} className="divide-y divide-line-soft">
                    {g.rows.map(r => {
                      const c = r.cells[sel]
                      return (
                        <div key={r.id} className="flex items-center justify-between gap-4 px-4 py-3">
                          <dt className={cn('min-w-0 text-sm', c.kind === 'no' ? 'text-muted' : 'font-medium text-body')}><span dir="auto">{t(`row_${r.id}`)}</span></dt>
                          <dd className="shrink-0"><CellView cell={c} t={t} text={cellText(c)} /></dd>
                        </div>
                      )
                    })}
                  </dl>
                )}
              </section>
            )
          })}
        </div>
      </div>
    </div>
  )
}

/** Short CRM highlights for one pricing card, from the same comparison data. */
export function PlanHighlights({ plans, index, featured }: { plans: PublicPlan[]; index: number; featured: boolean }) {
  const { t, cellText } = usePricingT()
  const groups = useMemo(() => buildCompare(plans), [plans])
  const items = planHighlights(groups, index)
  if (!items.length) return null
  const prev = index > 0 ? plans[index - 1] : null
  return (
    <div className={cn('rounded-2xl p-4', featured ? 'bg-white/[0.06] ring-1 ring-white/10' : 'bg-surface-2 ring-1 ring-line-soft')}>
      <p className={cn('mb-2.5 text-xs font-semibold', featured ? 'text-brand-green' : 'text-brand-ink')} dir="auto">
        {prev ? t('hl_more', { name: prev.name }) : t('hl_first')}
      </p>
      <ul className="flex flex-col gap-2">
        {items.map(h => {
          const value = cellText(h.cell)
          return (
            <li key={h.rowId} className="flex items-center justify-between gap-3 text-[13px] leading-snug">
              <span className="flex min-w-0 items-center gap-2">
                <span aria-hidden="true" className={cn('h-1.5 w-1.5 shrink-0 rounded-full', featured ? 'bg-brand-green' : 'bg-brand-ink')} />
                <span dir="auto" className={featured ? 'text-deep-ink' : 'text-body'}>{t(`row_${h.rowId}`)}</span>
              </span>
              {value && <bdi className={cn('tabular shrink-0 font-semibold', featured ? 'text-deep-ink' : 'text-ink')}>{value}</bdi>}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
