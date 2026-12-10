import React, { useMemo, useState } from 'react'
import { ChevronUpIcon, ChevronDownIcon } from '@heroicons/react/20/solid'
import { Avatar, Badge, Table, THead, TBody, TR, TH, TD, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/deals/deals'
import type { CrmDeal, CrmStage } from '@/lib/crm/types'
import { effectiveProbability } from '@/lib/crm/logic'
import { useMoney, isOverdue, dateOnly } from './format'

type SortKey = 'title' | 'stage' | 'value' | 'owner' | 'close' | 'probability' | 'updated'

/** Table of deals (desktop) / stacked rows (mobile), sortable by column. */
export function DealList({ deals, stages, onOpen }: { deals: CrmDeal[]; stages: CrmStage[]; onOpen: (id: string) => void }) {
  const { t, fmtDate, fmtRelative } = useT(messages)
  const { money } = useMoney()
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'updated', dir: -1 })
  const stageById = useMemo(() => new Map(stages.map(s => [s.id, s])), [stages])
  const stageIndex = useMemo(() => new Map(stages.map((s, i) => [s.id, i])), [stages])

  const rows = useMemo(() => {
    const val = (d: CrmDeal): string | number => {
      switch (sort.key) {
        case 'title': return d.title.toLowerCase()
        case 'stage': return stageIndex.get(d.stage_id) ?? 999
        case 'value': return Number(d.value)
        case 'owner': return (d.owner_member?.name || d.owner_member?.email || '￿').toLowerCase()
        case 'close': return d.expected_close_date || '9999-12-31'
        case 'probability': return effectiveProbability(d, stageById.get(d.stage_id))
        default: return d.updated_at
      }
    }
    return [...deals].sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * sort.dir })
  }, [deals, sort, stageById, stageIndex])

  const head = (key: SortKey, label: string, align: 'start' | 'end' = 'start') => {
    const active = sort.key === key
    const Icon = active && sort.dir === 1 ? ChevronUpIcon : ChevronDownIcon
    return (
      <TH align={align} aria-sort={active ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
        <button type="button" onClick={() => setSort(s => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : key === 'title' || key === 'stage' || key === 'close' ? 1 : -1 }))}
          className={cn('inline-flex items-center gap-1 rounded-md hover:text-ink', active && 'text-ink')}>
          {label}<Icon className={cn('h-3.5 w-3.5', !active && 'opacity-0')} aria-hidden="true" />
        </button>
      </TH>
    )
  }

  const status = (d: CrmDeal) => d.status === 'won' ? <Badge tone="success" size="sm">{t('status_won')}</Badge>
    : d.status === 'lost' ? <Badge tone="danger" size="sm">{t('status_lost')}</Badge> : null

  return (
    <>
      {/* Mobile */}
      <ul className="divide-y divide-line-soft md:hidden">
        {rows.map(d => {
          const s = stageById.get(d.stage_id)
          return (
            <li key={d.id}>
              <button type="button" onClick={() => onOpen(d.id)} className="flex w-full items-start gap-3 px-4 py-3.5 text-start hover:bg-surface-2">
                <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: s?.color }} aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2"><span className="truncate text-sm font-semibold text-ink" dir="auto">{d.title}</span>{status(d)}</span>
                  <span className="mt-0.5 block truncate text-xs text-muted">{s?.name}{d.contact ? ` · ${d.contact.name || d.contact.phone}` : ''}</span>
                </span>
                <span className="tabular shrink-0 text-sm font-bold text-ink"><bdi>{money(d.value, d.currency)}</bdi></span>
              </button>
            </li>
          )
        })}
      </ul>

      {/* Desktop */}
      <div className="hidden md:block">
        <Table minWidth={860} caption={t('list_caption')}>
          <THead>
            <TR>
              {head('title', t('th_deal'))}
              {head('stage', t('th_stage'))}
              {head('value', t('th_value'), 'end')}
              {head('probability', t('th_probability'), 'end')}
              {head('owner', t('th_owner'))}
              {head('close', t('th_close'))}
              {head('updated', t('th_updated'))}
            </TR>
          </THead>
          <TBody>
            {rows.map(d => {
              const s = stageById.get(d.stage_id)
              const owner = d.owner_member?.name || d.owner_member?.email
              const overdue = isOverdue(d.expected_close_date, d.status)
              return (
                <TR key={d.id} interactive onClick={() => onOpen(d.id)} className="border-t border-line-soft">
                  <TD>
                    <button type="button" className="text-start outline-none focus-visible:underline" onClick={e => { e.stopPropagation(); onOpen(d.id) }}>
                      <span className="flex items-center gap-2"><span className="font-semibold text-ink" dir="auto">{d.title}</span>{status(d)}</span>
                      {d.contact && <span className="block text-xs text-muted" dir="auto">{d.contact.name || <bdi dir="ltr">{d.contact.phone}</bdi>}</span>}
                    </button>
                  </TD>
                  <TD>
                    <span className="inline-flex items-center gap-2 text-body"><span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: s?.color }} aria-hidden="true" />{s?.name || '—'}</span>
                  </TD>
                  <TD align="end"><span className="tabular font-semibold text-ink"><bdi>{money(d.value, d.currency)}</bdi></span></TD>
                  <TD align="end"><span className="tabular text-body">{t('pct', { n: effectiveProbability(d, s) })}</span></TD>
                  <TD>{owner ? <span className="inline-flex items-center gap-2"><Avatar name={owner} size="xs" /><span className="truncate text-body">{owner}</span></span> : <span className="text-muted">{t('unassigned')}</span>}</TD>
                  <TD><span className={cn('tabular', overdue ? 'font-medium text-danger' : 'text-body')}>{d.expected_close_date ? fmtDate(dateOnly(d.expected_close_date)) : '—'}</span></TD>
                  <TD><span className="text-muted">{fmtRelative(d.updated_at)}</span></TD>
                </TR>
              )
            })}
          </TBody>
        </Table>
      </div>
    </>
  )
}
