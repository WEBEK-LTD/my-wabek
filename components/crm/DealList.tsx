import React, { useMemo } from 'react'
import { ChevronUpIcon, ChevronDownIcon } from '@heroicons/react/20/solid'
import { Avatar, Badge, Table, THead, TBody, TR, TH, TD, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/deals/deals'
import type { CrmDeal, CrmStage } from '@/lib/crm/types'
import { effectiveProbability } from '@/lib/crm/logic'
import { contactLabel } from '@/lib/channels/phone-display'
import { useMoney, isOverdue, dateOnly } from './format'

export type DealListSort = { key: 'title' | 'stage' | 'value' | 'owner' | 'expected_close_date' | 'probability' | 'updated_at'; order: 'asc' | 'desc' }
type SortKey = DealListSort['key']

/** One page of deals: a table (desktop) or stacked rows (mobile). The server sorts, so the order holds for all pages. */
export function DealList({ deals, stages, sort, onSort, onOpen }: { deals: CrmDeal[]; stages: CrmStage[]; sort: DealListSort; onSort: (s: DealListSort) => void; onOpen: (id: string) => void }) {
  const { t, fmtDate, fmtRelative } = useT(messages)
  const { money } = useMoney()
  const stageById = useMemo(() => new Map(stages.map(s => [s.id, s])), [stages])

  const head = (key: SortKey, label: string, align: 'start' | 'end' = 'start') => {
    const active = sort.key === key
    const Icon = active && sort.order === 'asc' ? ChevronUpIcon : ChevronDownIcon
    return (
      <TH align={align} aria-sort={active ? (sort.order === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button type="button" onClick={() => onSort({ key, order: active ? (sort.order === 'asc' ? 'desc' : 'asc') : key === 'value' || key === 'probability' || key === 'updated_at' ? 'desc' : 'asc' })}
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
        {deals.map(d => {
          const s = stageById.get(d.stage_id)
          return (
            <li key={d.id}>
              <button type="button" onClick={() => onOpen(d.id)} className="flex w-full items-start gap-3 px-4 py-3.5 text-start hover:bg-surface-2">
                <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: s?.color }} aria-hidden="true" />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2"><span className="truncate text-sm font-semibold text-ink" dir="auto">{d.title}</span>{status(d)}</span>
                  <span className="mt-0.5 block truncate text-xs text-muted">{s?.name}{contactLabel(d.contact) && <> · <bdi>{contactLabel(d.contact)}</bdi></>}</span>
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
              {head('expected_close_date', t('th_close'))}
              {head('updated_at', t('th_updated'))}
            </TR>
          </THead>
          <TBody>
            {deals.map(d => {
              const s = stageById.get(d.stage_id)
              const owner = d.owner_member?.name || d.owner_member?.email
              const overdue = isOverdue(d.expected_close_date, d.status)
              return (
                <TR key={d.id} interactive onClick={() => onOpen(d.id)} className="border-t border-line-soft">
                  <TD>
                    <button type="button" className="text-start outline-none focus-visible:underline" onClick={e => { e.stopPropagation(); onOpen(d.id) }}>
                      <span className="flex items-center gap-2"><span className="font-semibold text-ink" dir="auto">{d.title}</span>{status(d)}</span>
                      {contactLabel(d.contact) && <span className="block text-xs text-muted"><bdi>{contactLabel(d.contact)}</bdi></span>}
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
