// Warranties → QR registration pages: create pages, show / download / print their QR codes.
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowDownTrayIcon, ArrowTopRightOnSquareIcon, ClipboardDocumentIcon, PencilSquareIcon, PlusIcon, PrinterIcon, QrCodeIcon, TrashIcon, UserPlusIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, Card, ConfirmDialog, EmptyState, Skeleton, Tooltip } from '@/components/ui'
import { useQrSrc } from '@/components/numbers/QrDialog'
import { apiError } from '@/components/analytics/format'
import { CrmErrorState, errorCode } from '../StateViews'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-support/warranties'
import { PageFormModal, type PageFormValue, type RegPage } from './shared'

function QrCard({ page, url, canEdit, onEdit, onDelete }: { page: RegPage; url: string; canEdit: boolean; onEdit: () => void; onDelete: () => void }) {
  const { t, fmtNumber } = useT(messages)
  const src = useQrSrc(url)
  const copy = () => navigator.clipboard?.writeText(url).then(() => toast.success(t('link_copied')))
  const download = () => {
    if (!src) return
    const a = document.createElement('a')
    a.href = src
    a.download = `qr-${page.slug}.png`
    a.click()
  }
  const print = () => {
    if (!src) return
    const w = window.open('', '_blank', 'width=480,height=640')
    if (!w) return
    const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
    w.document.write(`<!doctype html><html dir="${document.documentElement.dir}"><head><meta charset="utf-8"><title>${esc(page.title)}</title>
      <style>body{font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}
      .c{border:2px solid #0f3d40;border-radius:20px;padding:28px;text-align:center;width:300px}h1{font-size:20px;margin:0 0 4px}
      p{color:#444;margin:4px 0}img{width:220px;height:220px;margin:12px auto;display:block}small{color:#666;word-break:break-all}</style></head>
      <body><div class="c"><h1>${esc(page.product_name)}</h1><p><b>${esc(t('print_scan'))}</b></p><img src="${src}" alt=""/><p>${esc(t('print_hint'))}</p><small>${esc(url)}</small></div>
      <script>window.onload=function(){window.print()}</script></body></html>`)
    w.document.close()
  }
  return (
    <Card padding="none" className="flex flex-col overflow-hidden">
      <div className="flex items-start gap-4 p-5">
        <div className="flex h-28 w-28 shrink-0 items-center justify-center rounded-card border border-line bg-white p-1.5">
          {src
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={src} alt={t('download_qr')} className="h-full w-full" />
            : <QrCodeIcon className="h-10 w-10 text-muted" aria-hidden="true" />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate font-semibold text-ink" dir="auto">{page.product_name}</h3>
            <Badge size="sm" tone={page.is_active ? 'success' : 'neutral'} dot>{page.is_active ? t('active') : t('inactive')}</Badge>
          </div>
          <p className="mt-0.5 truncate text-sm text-body" dir="auto">{page.title}</p>
          <p className="mt-1.5 truncate font-mono text-xs text-link" dir="ltr">{url.replace(/^https?:\/\//, '')}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge size="sm" tone="brand">{t('f_months', { n: fmtNumber(page.warranty_months) })}</Badge>
            <Badge size="sm" tone="neutral" icon={UserPlusIcon}>{t('registrations', { n: fmtNumber(page.registrations) })}</Badge>
          </div>
        </div>
      </div>
      <div className="mt-auto flex flex-wrap items-center gap-1.5 border-t border-line-soft bg-surface-2/50 px-4 py-2.5">
        <Button size="xs" variant="secondary" icon={ArrowDownTrayIcon} onClick={download} disabled={!src}>{t('download_qr')}</Button>
        <Button size="xs" variant="secondary" icon={PrinterIcon} onClick={print} disabled={!src}>{t('print_card')}</Button>
        <Tooltip content={t('copy_link')}><Button size="icon-sm" variant="ghost" icon={ClipboardDocumentIcon} aria-label={t('copy_link')} onClick={copy} /></Tooltip>
        <Tooltip content={t('open_page')}><Button size="icon-sm" variant="ghost" icon={ArrowTopRightOnSquareIcon} aria-label={t('open_page')} href={url} external /></Tooltip>
        {canEdit && (
          <span className="ms-auto flex gap-1">
            <Tooltip content={t('edit')}><Button size="icon-sm" variant="ghost" icon={PencilSquareIcon} aria-label={t('edit')} onClick={onEdit} /></Tooltip>
            <Tooltip content={t('delete')}><Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={t('delete')} className="hover:text-danger" onClick={onDelete} /></Tooltip>
          </span>
        )}
      </div>
    </Card>
  )
}

export default function QrPagesTab({ canEdit, create, onCreateSeen }: { canEdit: boolean; /** The page's "New QR page" button was pressed. */ create: boolean; onCreateSeen: () => void }) {
  const { t, fmtNumber } = useT(messages)
  const qc = useQueryClient()
  const [editing, setEditing] = useState<RegPage | 'new' | null>(null)
  const [deleting, setDeleting] = useState<RegPage | null>(null)
  const [slugError, setSlugError] = useState<string | null>(null)
  useEffect(() => {
    if (!create) return
    setEditing('new'); setSlugError(null); onCreateSeen()
  }, [create, onCreateSeen])

  const { data, isLoading, isError, error, refetch } = useQuery<{ pages: RegPage[]; base_url: string }>('crm-wpages',
    () => axios.get('/api/crm/warranties/pages').then(r => r.data), { retry: false })
  const { data: inst } = useQuery('instances', () => axios.get('/api/whatsapp/instances').then(r => r.data), { retry: false })
  const instances = ((inst?.instances || []) as { id: string; display_name?: string; phone_number?: string }[])
    .map(i => ({ id: i.id, label: [i.display_name, i.phone_number ? `+${String(i.phone_number).replace(/^\+/, '')}` : ''].filter(Boolean).join(' · ') }))
  const base = data?.base_url || '/warranty/'
  const current = editing === 'new' ? null : editing

  const save = useMutation((v: PageFormValue) => {
    const body = { ...v, welcome_message: v.welcome_message.trim() || null, tag: v.tag.trim() || null, instance_id: v.instance_id || null }
    return current ? axios.patch(`/api/crm/warranties/pages/${current.id}`, body) : axios.post('/api/crm/warranties/pages', body)
  }, {
    onSuccess: () => { qc.invalidateQueries('crm-wpages'); setEditing(null); toast.success(current ? t('saved') : t('created')) },
    onError: (e: unknown) => {
      if (errorCode(e) === 'slug_taken') setSlugError(apiError(e, t('save_failed')))
      else toast.error(apiError(e, t('save_failed')))
    },
  })
  const close = useMutation((id: string) => axios.patch(`/api/crm/warranties/pages/${id}`, { is_active: false }), {
    onSuccess: () => { qc.invalidateQueries('crm-wpages'); setDeleting(null); toast.success(t('saved')) },
    onError: (e: unknown) => void toast.error(apiError(e, t('save_failed'))),
  })
  const del = useMutation((id: string) => axios.delete(`/api/crm/warranties/pages/${id}`), {
    onSuccess: () => { qc.invalidateQueries('crm-wpages'); setDeleting(null); toast.success(t('deleted')) },
    onError: (e: unknown) => { if (errorCode(e) === 'has_labels') { setDeleting(null); qc.invalidateQueries('crm-wpages') } toast.error(apiError(e, t('delete_failed'))) },
  })

  return (
    <>
      {isError ? (
        <Card><CrmErrorState error={error} onRetry={() => refetch()} /></Card>
      ) : isLoading ? (
        <div className="grid gap-4 lg:grid-cols-2">{[0, 1].map(i => <Card key={i}><Skeleton lines={4} /></Card>)}</div>
      ) : !data?.pages.length ? (
        <EmptyState variant="card" icon={QrCodeIcon} title={t('p_empty_title')} description={t('p_empty_desc')}
          action={canEdit ? <Button icon={PlusIcon} onClick={() => { setEditing('new'); setSlugError(null) }}>{t('new_page')}</Button> : undefined} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {data.pages.map(p => (
            <QrCard key={p.id} page={p} url={`${base}${p.slug}`} canEdit={canEdit}
              onEdit={() => { setEditing(p); setSlugError(null) }} onDelete={() => setDeleting(p)} />
          ))}
        </div>
      )}
      <PageFormModal open={editing !== null} initial={current} instances={instances} baseUrl={base} saving={save.isLoading} slugError={slugError}
        onClose={() => setEditing(null)} onSave={v => { setSlugError(null); save.mutate(v) }} />
      <ConfirmDialog open={!!deleting?.labels} onClose={() => setDeleting(null)} onConfirm={() => { if (deleting?.is_active) close.mutate(deleting.id); else setDeleting(null) }}
        title={t('labels_p_title')} description={t(deleting?.is_active ? 'labels_p_desc' : 'labels_p_off', { n: fmtNumber(deleting?.labels || 0) })}
        confirmLabel={t(deleting?.is_active ? 'labels_p_close' : 'labels_p_ok')} loading={close.isLoading} />
      <ConfirmDialog destructive open={!!deleting && !deleting.labels} onClose={() => setDeleting(null)} onConfirm={() => { if (deleting) del.mutate(deleting.id) }}
        title={t('delete_p_title')} description={t('delete_p_desc')} confirmLabel={t('delete')} loading={del.isLoading} />
    </>
  )
}
