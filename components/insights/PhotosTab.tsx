// Insights › Photo matches (#92): customer pictures, what the vision model
// saw, the catalog products they match (with why), and a one-click send.
import React, { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { CameraIcon, PaperAirplaneIcon, PhotoIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, EmptyState, ProgressBar, Skeleton, cn } from '@/components/ui'
import type { Tone } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import type { ProductMatch } from '@/lib/insights/photo-match'
import { contactLabel, insErrorText, useInsT, useMoney, type InsKey } from './shared'

interface Photo {
  id: string; phone: string; media_url: string; mode: 'suggest' | 'auto'; status: string; description: string | null
  matches: ProductMatch[]; replied_at: string | null; reply_error: string | null; created_at: string
  contact: { id: string; name: string | null; phone: string | null } | null
}
interface Product { id: string; name: string; price: number; currency: string; image_url: string | null; sku: string | null; is_active: boolean }

const STATUS_TONE: Record<string, Tone> = { queued: 'neutral', processing: 'info', matched: 'success', no_match: 'warning', not_product: 'neutral', failed: 'danger', quota: 'warning' }

function PhotoCard({ p, products, canEdit, minScore }: { p: Photo; products: Record<string, Product>; canEdit: boolean; minScore: number }) {
  const { t, fmtNumber, fmtRelative } = useInsT()
  const qc = useQueryClient()
  const good = (p.matches || []).filter(m => products[m.product_id])
  const [pick, setPick] = useState<Set<string>>(() => new Set(good.filter(m => m.score >= minScore).slice(0, 3).map(m => m.product_id)))
  const send = useMutation(() => axios.post(`/api/crm/insights/photos/${p.id}/send`, { product_ids: Array.from(pick) }), {
    onSuccess: () => { toast.success(t('products_sent')); qc.invalidateQueries('insights-photos') },
    onError: (e: unknown) => { toast.error(insErrorText(e, t)) },
  })
  return (
    <Card padding="none" as="article" className="overflow-hidden">
      <div className="flex flex-col sm:flex-row">
        <a href={p.media_url} target="_blank" rel="noreferrer noopener" className="relative block h-48 shrink-0 bg-surface-3 sm:h-auto sm:w-44" aria-label={t('photo_open')}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={p.media_url} alt="" loading="lazy" className="h-full w-full object-cover" />
        </a>
        <div className="min-w-0 flex-1 space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-sm font-semibold text-ink" dir="auto">{t('photo_from', { name: contactLabel(p.contact || { phone: p.phone }) })}</span>
            <span className="text-xs text-muted">· {fmtRelative(p.created_at)}</span>
            <span className="flex-1" />
            <Badge tone={STATUS_TONE[p.status] || 'neutral'} size="sm" dot pulse={p.status === 'processing'}>{t(`ps_${p.status}` as InsKey)}</Badge>
            {p.replied_at && <Badge tone="success" size="sm">{p.mode === 'auto' ? t('photo_auto_replied') : t('photo_replied')}</Badge>}
            {p.reply_error && !p.replied_at && <Badge tone="danger" size="sm">{t('photo_reply_failed')}</Badge>}
          </div>
          {p.description && <p className="text-sm text-body" dir="auto">{p.description}</p>}
          {good.length > 0 && (
            <ul className="grid gap-2 md:grid-cols-2">
              {good.map(m => {
                const prod = products[m.product_id]
                const on = pick.has(m.product_id)
                return (
                  <li key={m.product_id}>
                    <label className={cn('flex cursor-pointer items-center gap-3 rounded-xl border p-2.5 transition', on ? 'border-brand-teal bg-brand-teal/5' : 'border-line-soft hover:border-line-strong', !canEdit && 'cursor-default')}>
                      {canEdit && <input type="checkbox" className="h-4 w-4 shrink-0 accent-[#12B5BE]" checked={on} onChange={() => setPick(s => { const n = new Set(s); if (n.has(m.product_id)) n.delete(m.product_id); else if (n.size < 5) n.add(m.product_id); return n })} />}
                      <span className="h-11 w-11 shrink-0 overflow-hidden rounded-lg bg-surface-3">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        {prod.image_url ? <img src={prod.image_url} alt="" className="h-full w-full object-cover" loading="lazy" /> : <PhotoIcon className="m-3 h-5 w-5 text-muted" aria-hidden="true" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-ink" dir="auto">{prod.name}</span>
                        <span className="block truncate text-2xs text-muted">{m.reasons.map(r => t(`reason_${r}` as InsKey)).join(' · ')}</span>
                        <ProgressBar value={m.score} className="mt-1.5" size="sm" aria-label={t('match_score', { n: m.score })} />
                      </span>
                      <span className="shrink-0 text-end">
                        <span className="block text-xs font-semibold tabular text-ink">{t('match_score', { n: fmtNumber(m.score) })}</span>
                        <PriceText value={prod.price} currency={prod.currency} />
                      </span>
                    </label>
                  </li>
                )
              })}
            </ul>
          )}
          {canEdit && good.length > 0 && (
            <div className="flex justify-end">
              <Button size="sm" icon={PaperAirplaneIcon} disabled={!pick.size} loading={send.isLoading} onClick={() => send.mutate()}>{t('send_products', { n: fmtNumber(pick.size) })}</Button>
            </div>
          )}
        </div>
      </div>
    </Card>
  )
}

function PriceText({ value, currency }: { value: number; currency: string }) {
  const money = useMoney(currency)
  return <span className="block text-2xs tabular text-muted">{money(value)}</span>
}

export function PhotosTab({ mode, usage, canEdit, minScore, onSettings }: { mode: string; usage: { used: number; limit: number }; canEdit: boolean; minScore: number; onSettings: () => void }) {
  const { t, fmtNumber } = useInsT()
  const q = useQuery<{ photos: Photo[]; products: Record<string, Product> }>('insights-photos', () => axios.get('/api/crm/insights/photos?limit=30').then(r => r.data), { retry: false, refetchInterval: 30_000 })
  const photos = q.data?.photos || []
  return (
    <div className="space-y-4">
      <Card padding="sm" className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <span className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink sm:flex"><CameraIcon className="h-5 w-5" aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">{t('photos_title')}</p>
          <p className="text-xs text-muted">{t('photos_desc')}</p>
        </div>
        <div className="sm:w-64">
          <p className="mb-1 text-xs tabular text-muted">{usage.limit < 0 ? t('photos_usage_unlimited', { used: fmtNumber(usage.used) }) : t('photos_usage', { used: fmtNumber(usage.used), limit: fmtNumber(usage.limit) })}</p>
          {usage.limit > 0 && <ProgressBar value={usage.used} max={usage.limit} size="sm" />}
        </div>
      </Card>
      {mode === 'off' && (
        <EmptyState variant="card" icon={CameraIcon} title={t('photos_off_title')} description={t('photos_off_desc')}
          action={canEdit ? <Button variant="secondary" onClick={onSettings}>{t('settings')}</Button> : undefined} />
      )}
      {q.isLoading ? (
        <div className="space-y-3" aria-busy="true">{[0, 1].map(i => <Card key={i} padding="none" className="flex"><Skeleton className="h-40 w-44" /><div className="flex-1 space-y-2 p-4"><Skeleton className="h-4 w-1/3" /><Skeleton className="h-3 w-2/3" /><Skeleton className="h-12 w-full" /></div></Card>)}</div>
      ) : q.isError ? (
        <Card><LoadError title={t('load_failed')} description={insErrorText(q.error, t)} onRetry={() => q.refetch()} /></Card>
      ) : photos.length === 0 ? (
        mode !== 'off' && <EmptyState variant="card" icon={PhotoIcon} title={t('photos_empty_title')} description={t('photos_empty_desc')} />
      ) : (
        <div className="space-y-3">{photos.map(p => <PhotoCard key={p.id} p={p} products={q.data?.products || {}} canEdit={canEdit} minScore={minScore} />)}</div>
      )}
    </div>
  )
}
