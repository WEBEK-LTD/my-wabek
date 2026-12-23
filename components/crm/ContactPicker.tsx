import React, { useEffect, useId, useRef, useState } from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import { MagnifyingGlassIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { Avatar, Spinner, cn, Floating } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/deals/deals'
import type { CrmContactRef } from '@/lib/crm/types'
import { contactLabel, phoneText } from '@/lib/channels/phone-display'

/**
 * Searchable contact combobox. `value` null = no contact. `area`: the section it
 * stands in, for people who may edit there but do not have the CRM section.
 */
export function ContactPicker({ value, onChange, disabled, id, area }: {
  value: CrmContactRef | null
  onChange: (c: CrmContactRef | null) => void
  disabled?: boolean
  id?: string
  area?: 'support' | 'lead_capture'
}) {
  const { t } = useT(messages)
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [debounced, setDebounced] = useState('')
  const [active, setActive] = useState(0)
  const listId = useId()
  const wrap = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLElement>(null)

  useEffect(() => { const h = window.setTimeout(() => setDebounced(q), 250); return () => window.clearTimeout(h) }, [q])
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node) && !listRef.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  const { data, isFetching, error } = useQuery<{ contacts: CrmContactRef[] }>(
    ['crm', 'contact-search', area || '', debounced],
    () => (area ? axios.get('/api/crm/contact-search', { params: { area, q: debounced } }) : axios.get('/api/crm/contacts', { params: { search: debounced, limit: 8 } })).then(r => r.data),
    { enabled: open, keepPreviousData: true, staleTime: 30_000, retry: false },
  )
  const results = error ? [] : data?.contacts || []
  const refused = (error as { response?: { data?: { code?: string } } } | null)?.response?.data?.code === 'member_forbidden'

  if (value && !open) {
    return (
      <div className="flex h-11 items-center gap-2.5 rounded-field border border-line bg-surface px-3">
        <Avatar name={contactLabel(value, '?')} size="xs" />
        <span className="min-w-0 flex-1 truncate text-sm text-ink" dir="auto">{value.name || <bdi dir="ltr">{phoneText(value.phone) || '—'}</bdi>}</span>
        {value.name && phoneText(value.phone) && <span className="tabular hidden truncate text-xs text-muted sm:inline" dir="ltr">{phoneText(value.phone)}</span>}
        {!disabled && (
          <>
            <button type="button" className="rounded-lg px-2 py-1 text-xs font-medium text-link hover:bg-surface-3" onClick={() => { setOpen(true); setQ('') }}>{t('change')}</button>
            <button type="button" aria-label={t('remove_contact')} className="flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-surface-3 hover:text-ink" onClick={() => onChange(null)}>
              <XMarkIcon className="h-4 w-4" aria-hidden="true" />
            </button>
          </>
        )}
      </div>
    )
  }

  const pick = (c: CrmContactRef) => { onChange(c); setOpen(false); setQ('') }

  return (
    <div ref={wrap} className="relative">
      <MagnifyingGlassIcon className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
      <input
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && results[active] ? `${listId}-${active}` : undefined}
        disabled={disabled}
        value={q}
        placeholder={t('f_contact_ph')}
        onFocus={() => setOpen(true)}
        onChange={e => { setQ(e.target.value); setOpen(true); setActive(0) }}
        onKeyDown={e => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive(a => Math.min(a + 1, results.length - 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive(a => Math.max(a - 1, 0)) }
          else if (e.key === 'Enter' && open && results[active]) { e.preventDefault(); pick(results[active]) }
          else if (e.key === 'Escape') { setOpen(false) }
        }}
        className="h-11 w-full rounded-field border border-line bg-surface pe-9 ps-10 text-sm text-ink outline-none transition placeholder:text-muted/80 focus:border-brand-teal focus:shadow-ring disabled:opacity-60"
      />
      {isFetching && open && <Spinner className="absolute end-3 top-1/2 h-4 w-4 -translate-y-1/2" />}
      {open && (
        <Floating open anchor={wrap} matchWidth gap={6} ref={listRef} as="ul" id={listId} role="listbox" className="max-h-64 overflow-y-auto rounded-card border border-line bg-surface p-1.5 shadow-dropdown">
          {!!error && !isFetching && <li className="px-3 py-4 text-center text-sm text-danger" role="alert">{t(refused ? 'contact_search_no_access' : 'contact_search_failed')}</li>}
          {results.length === 0 && !isFetching && !error && <li className="px-3 py-4 text-center text-sm text-muted">{t('contact_search_empty')}</li>}
          {results.map((c, i) => (
            <li key={c.id} id={`${listId}-${i}`} role="option" aria-selected={i === active}
              onMouseDown={e => { e.preventDefault(); pick(c) }}
              onMouseEnter={() => setActive(i)}
              className={cn('flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2', i === active ? 'bg-surface-3' : '')}>
              <Avatar name={contactLabel(c, '?')} size="sm" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-ink" dir="auto">{c.name || <bdi dir="ltr">{phoneText(c.phone) || '—'}</bdi>}</span>
                {c.name && phoneText(c.phone) && <span className="tabular block truncate text-xs text-muted" dir="ltr" style={{ textAlign: 'start' }}>{phoneText(c.phone)}</span>}
              </span>
            </li>
          ))}
        </Floating>
      )}
    </div>
  )
}
