// Search the catalog and pick a product (order form, send-product, recurring orders).
import React, { useEffect, useRef, useState } from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import { PlusIcon } from '@heroicons/react/24/outline'
import { SearchInput, Skeleton, cn, Floating } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/commerce/products'
import { ProductThumb, useMoney } from './shared'

export interface PickedProduct {
  id: string; name: string; sku: string | null; price: number; currency: string; image_url: string | null
  track_inventory: boolean; stock_qty: number; is_active: boolean; meta_retailer_id?: string | null
}

export function ProductPicker({ onPick, exclude = [], placeholder, autoFocus }: { onPick: (p: PickedProduct) => void; exclude?: string[]; placeholder?: string; autoFocus?: boolean }) {
  const { t, fmtNumber } = useT(messages)
  const money = useMoney()
  const [q, setQ] = useState('')
  const [debounced, setDebounced] = useState('')
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLElement>(null)
  useEffect(() => { const id = setTimeout(() => setDebounced(q), 250); return () => clearTimeout(id) }, [q])
  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node) && !listRef.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [])
  const { data, isLoading } = useQuery<{ products: PickedProduct[] }>(['commerce-pick', debounced], () =>
    axios.get('/api/commerce/products', { params: { q: debounced, status: 'active', limit: 8 } }).then(r => r.data), { enabled: open, keepPreviousData: true })
  const list = (data?.products || []).filter(p => !exclude.includes(p.id))

  return (
    <div ref={box} className="relative">
      <SearchInput value={q} onChange={v => { setQ(v); setOpen(true) }} onFocus={() => setOpen(true)} placeholder={placeholder || t('picker_ph')} size="sm" autoFocus={autoFocus} aria-label={t('picker_ph')} />
      {open && (
        <Floating open anchor={box} matchWidth gap={4} ref={listRef} className="max-h-72 overflow-y-auto rounded-card border border-line bg-surface p-1 shadow-dropdown" role="listbox">
          {isLoading && !data ? (
            <div className="space-y-2 p-2">{[0, 1, 2].map(i => <Skeleton key={i} className="h-10" />)}</div>
          ) : list.length === 0 ? (
            <p className="px-3 py-4 text-center text-sm text-muted">{debounced ? t('picker_none') : t('picker_empty')}</p>
          ) : list.map(p => {
            const out = p.track_inventory && p.stock_qty <= 0
            return (
              <button key={p.id} type="button" role="option" aria-selected={false} disabled={out}
                onClick={() => { onPick(p); setQ(''); setOpen(false) }}
                className={cn('flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-start transition', out ? 'cursor-not-allowed opacity-55' : 'hover:bg-surface-2')}>
                <ProductThumb src={p.image_url} alt="" className="h-9 w-9" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-ink" dir="auto">{p.name}</span>
                  <span className="block truncate text-xs text-muted">
                    {p.sku ? <span dir="ltr">{p.sku}</span> : null}{p.sku ? ' · ' : ''}
                    {p.track_inventory ? (out ? t('out_of_stock') : t('in_stock_n', { n: fmtNumber(p.stock_qty) })) : t('not_tracked')}
                  </span>
                </span>
                <span className="tabular shrink-0 text-sm font-semibold text-ink">{money(p.price, p.currency)}</span>
                {!out && <PlusIcon className="h-4 w-4 shrink-0 text-brand-ink" aria-hidden="true" />}
              </button>
            )
          })}
        </Floating>
      )}
    </div>
  )
}
