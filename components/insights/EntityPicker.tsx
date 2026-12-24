// Searchable choice of a company or an open deal: an account can have thousands, so the list
// comes from the server while typing (same behaviour as components/crm/ContactPicker).
import React, { useEffect, useId, useRef, useState } from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import { BriefcaseIcon, BuildingOffice2Icon, MagnifyingGlassIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { Floating, Spinner, cn, useField } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import dict from '@/locales/dashboard/insights/common'

export interface EntityRef { id: string; name: string }
type Kind = 'company' | 'deal'

async function search(kind: Kind, term: string): Promise<EntityRef[]> {
  if (kind === 'company') {
    const { data } = await axios.get('/api/crm/companies', { params: { search: term, limit: 20, sort: 'name' } })
    return (data.companies || []).map((c: EntityRef) => ({ id: c.id, name: c.name }))
  }
  const { data } = await axios.get('/api/crm/deals', { params: { status: 'open', q: term, limit: 20 } })
  return (data.deals || []).map((d: { id: string; title: string }) => ({ id: d.id, name: d.title }))
}

/** `value` null = nothing chosen. `fixed`: choices that are always offered first, e.g. "No company". */
export function EntityPicker({ kind, value, onChange, fixed = [], placeholder }: {
  kind: Kind
  value: EntityRef | null
  onChange: (v: EntityRef | null) => void
  fixed?: EntityRef[]
  placeholder?: string
}) {
  const { t } = useT(dict)
  const field = useField()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [debounced, setDebounced] = useState('')
  const [active, setActive] = useState(0)
  const listId = useId()
  const wrap = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLElement>(null)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => { const h = window.setTimeout(() => setDebounced(q.trim()), 250); return () => window.clearTimeout(h) }, [q])
  useEffect(() => {
    if (!open) return
    input.current?.focus()
    const close = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node) && !listRef.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  const found = useQuery(['ib-entity-search', kind, debounced], () => search(kind, debounced), { enabled: open, keepPreviousData: true, staleTime: 30_000, retry: false })
  const results = [...(debounced ? [] : fixed), ...(found.isError ? [] : found.data || [])]
  const Icon = kind === 'company' ? BuildingOffice2Icon : BriefcaseIcon
  const pick = (v: EntityRef) => { onChange(v); setOpen(false); setQ('') }

  if (value && !open) return (
    <div className="flex h-11 items-center gap-2.5 rounded-field border border-line bg-surface px-3">
      <Icon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate text-sm text-ink" dir="auto">{value.name || '…'}</span>
      <button type="button" id={field?.id} className="rounded-lg px-2 py-1 text-xs font-medium text-link hover:bg-surface-3" onClick={() => { setQ(''); setActive(0); setOpen(true) }}>{t('pick_change')}</button>
      <button type="button" aria-label={t('pick_clear')} className="flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-surface-3 hover:text-ink" onClick={() => onChange(null)}>
        <XMarkIcon className="h-4 w-4" aria-hidden="true" />
      </button>
    </div>
  )

  return (
    <div ref={wrap} className="relative">
      <MagnifyingGlassIcon className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
      <input
        ref={input}
        id={field?.id}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && results[active] ? `${listId}-${active}` : undefined}
        value={q}
        dir="auto"
        placeholder={placeholder || t(kind === 'company' ? 'pick_company_ph' : 'pick_deal_ph')}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onChange={e => { setQ(e.target.value); setOpen(true); setActive(0) }}
        onKeyDown={e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive(a => Math.min(a + 1, results.length - 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)) }
          else if (e.key === 'Enter') { e.preventDefault(); if (open && results[active]) pick(results[active]) }
          else if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false) }
          else if (e.key === 'Tab') setOpen(false)
        }}
        className="h-11 w-full rounded-field border border-line bg-surface pe-9 ps-10 text-sm text-ink outline-none transition placeholder:text-muted/80 focus:border-brand-teal focus:shadow-ring"
      />
      {found.isFetching && open && <Spinner className="absolute end-3 top-1/2 h-4 w-4 -translate-y-1/2" />}
      {open && (
        <Floating open anchor={wrap} matchWidth gap={6} ref={listRef} as="ul" id={listId} role="listbox" className="max-h-64 overflow-y-auto rounded-card border border-line bg-surface p-1.5 shadow-dropdown">
          {results.map((r, i) => (
            <li key={r.id} id={`${listId}-${i}`} role="option" aria-selected={i === active}
              onMouseDown={e => { e.preventDefault(); pick(r) }} onMouseEnter={() => setActive(i)}
              className={cn('flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm text-ink', i === active && 'bg-surface-3')}>
              <span className="min-w-0 flex-1 truncate" dir="auto">{r.name}</span>
            </li>
          ))}
          {found.isError && !found.isFetching && <li className="px-3 py-4 text-center text-sm text-danger" role="alert">{t('pick_failed')}</li>}
          {!found.isError && !found.isFetching && (found.data || []).length === 0 && <li className="px-3 py-4 text-center text-sm text-muted">{t('pick_empty')}</li>}
        </Floating>
      )}
    </div>
  )
}
