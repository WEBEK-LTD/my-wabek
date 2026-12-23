// Contact page → Files tab: the customer's file library (#79).
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useDropzone } from 'react-dropzone'
import {
  ArrowDownTrayIcon, CloudArrowUpIcon, DocumentIcon, DocumentTextIcon, EllipsisVerticalIcon, EyeIcon,
  FolderOpenIcon, PencilSquareIcon, PhotoIcon, TableCellsIcon, TrashIcon, FilmIcon, MusicalNoteIcon,
} from '@heroicons/react/24/outline'
import {
  Badge, Button, ConfirmDialog, Dropdown, EmptyState, Field, Input, Modal, ProgressBar, Select, Skeleton, Tabs, cn,
} from '@/components/ui'
import { CrmErrorState, errorCode } from '../StateViews'
import type { ContactPanelProps } from '../ContactCrmSection'
import { apiError } from '@/components/analytics/format'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-support/files'
import common from '@/locales/dashboard/crm-support/common'
import commonA from '@/locales/dashboard/common-a'
import { usePortalFileShare } from '@/components/portal/usePortalFileShare'
import { FILE_CATEGORIES, FILE_MIME_EXT, MAX_FILE_BYTES, fileMime, previewKind, sizeParts, type FileCategory } from '@/lib/crm-support/file-types'
import { uploadCustomerFile } from './uploadFile'

export interface LibraryFile {
  id: string
  contact_id: string
  name: string
  mime_type: string
  size_bytes: number
  category: FileCategory
  source: 'upload' | 'chat' | 'contract' | 'api'
  note: string | null
  created_at: string
  has_preview: boolean
}

interface FilesResponse { files: LibraryFile[]; usage: { used_bytes: number; limit_mb: number } }

const KIND_ICON = { image: PhotoIcon, pdf: DocumentTextIcon, video: FilmIcon, audio: MusicalNoteIcon, sheet: TableCellsIcon, doc: DocumentTextIcon, file: DocumentIcon }
const KIND_TINT = {
  image: 'bg-violet-bg text-violet', pdf: 'bg-danger-bg text-danger', video: 'bg-info-bg text-info', audio: 'bg-info-bg text-info',
  sheet: 'bg-success-bg text-success', doc: 'bg-chip text-brand-ink', file: 'bg-surface-3 text-muted',
}
const SOURCE_TONE = { upload: 'neutral', chat: 'brand', contract: 'violet', api: 'info' } as const
const MAX_FILES = 10
const url = (f: LibraryFile, inline = true) => `/api/crm/files/${f.id}/download${inline ? '?inline=1' : ''}`

export function useFileSize() {
  const { t, fmtNumber } = useT(messages)
  return (bytes: number) => {
    const p = sizeParts(bytes)
    return t(`size_${p.unit}` as 'size_MB', { n: fmtNumber(p.value) })
  }
}

export default function ContactFilesPanel({ contactId, canEdit }: ContactPanelProps) {
  const { t, fmtNumber, fmtDate } = useT(messages)
  const { t: tc } = useT(common)
  const fmtSize = useFileSize()
  const qc = useQueryClient()
  const key = ['crm-files', contactId]
  const [filter, setFilter] = useState<'all' | FileCategory>('all')
  const [uploads, setUploads] = useState<{ name: string; pct: number }[]>([])
  const [preview, setPreview] = useState<LibraryFile | null>(null)
  const [editing, setEditing] = useState<LibraryFile | null>(null)
  const [toDelete, setToDelete] = useState<LibraryFile | null>(null)
  const portalShare = usePortalFileShare(contactId)

  const { data, isLoading, isError, error, refetch } = useQuery<FilesResponse>(key,
    () => axios.get('/api/crm/files', { params: { contact_id: contactId } }).then(r => r.data), { retry: false })
  const files = data?.files || []
  const usage = data?.usage
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: files.length }
    for (const f of files) c[f.category] = (c[f.category] || 0) + 1
    return c
  }, [files])
  const shown = filter === 'all' ? files : files.filter(f => f.category === filter)

  const maxMb = MAX_FILE_BYTES / 1024 / 1024
  const upload = async (file: File) => {
    const mime = fileMime(file.name, file.type)
    if (!mime) { toast.error(t('bad_type', { name: file.name })); return }
    if (file.size > MAX_FILE_BYTES) { toast.error(t('too_large', { name: file.name, size: maxMb })); return }
    setUploads(u => [...u, { name: file.name, pct: 0 }])
    try {
      await uploadCustomerFile(contactId, file, mime, pct => setUploads(u => u.map(x => (x.name === file.name ? { ...x, pct } : x))))
      toast.success(t('uploaded', { name: file.name }))
    } catch (e) {
      const code = errorCode(e)
      toast.error(code === 'storage_full' ? t('storage_full') : code === 'file_type' ? t('bad_type', { name: file.name }) : apiError(e, t('upload_failed', { name: file.name })))
    } finally {
      setUploads(u => u.filter(x => x.name !== file.name))
      qc.invalidateQueries(key)
    }
  }

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    disabled: !canEdit,
    multiple: true,
    maxFiles: MAX_FILES,
    accept: Object.fromEntries(Object.entries(FILE_MIME_EXT).map(([m, ext]) => [m, [`.${ext}`]])),
    onDrop: (accepted, rejected) => {
      if (rejected.some(r => r.errors.some(e => e.code === 'too-many-files'))) return void toast.error(t('too_many', { n: fmtNumber(MAX_FILES) }))
      rejected.forEach(r => toast.error(t('bad_type', { name: r.file.name })))
      accepted.reduce((p, f) => p.then(() => upload(f)), Promise.resolve())
    },
  })

  const saveMut = useMutation((f: { id: string; name: string; category: FileCategory; note: string }) =>
    axios.patch(`/api/crm/files/${f.id}`, { name: f.name, category: f.category, note: f.note || null }), {
    onSuccess: () => { qc.invalidateQueries(key); setEditing(null); toast.success(t('saved')) },
    onError: (e: unknown) => void toast.error(apiError(e, t('save_failed'))),
  })
  const deleteMut = useMutation((id: string) => axios.delete(`/api/crm/files/${id}`), {
    onSuccess: () => { qc.invalidateQueries(key); setToDelete(null); toast.success(t('deleted')) },
    onError: (e: unknown) => void toast.error(apiError(e, t('delete_failed'))),
  })

  if (isError) return <div className="border-t border-line-soft"><CrmErrorState error={error} onRetry={() => refetch()} size="sm" /></div>

  const limitBytes = usage && usage.limit_mb > 0 ? usage.limit_mb * 1024 * 1024 : 0
  return (
    <div className="flex flex-col gap-4 px-5 pb-5 pt-4 sm:px-6">
      {canEdit && (
        <div {...getRootProps()}
          className={cn('flex cursor-pointer flex-col items-center gap-1.5 rounded-card border-2 border-dashed px-4 py-5 text-center transition',
            isDragActive ? 'border-brand-teal bg-chip/60' : 'border-line-strong hover:border-brand-teal/60 hover:bg-surface-2')}>
          <input {...getInputProps()} aria-label={t('drop_title')} />
          <CloudArrowUpIcon className="h-7 w-7 text-brand-teal" aria-hidden="true" />
          <p className="text-sm font-medium text-ink">{isDragActive ? t('drop_active') : t('drop_title')}</p>
          <p className="text-xs text-muted">{t('drop_hint', { size: maxMb })}</p>
        </div>
      )}
      {uploads.map(u => (
        <ProgressBar key={u.name} value={u.pct} size="xs" label={<span className="truncate text-xs">{t('uploading', { name: u.name })}</span>} showValue />
      ))}

      {usage && (
        <div className="rounded-card bg-surface-2 px-3.5 py-2.5">
          {limitBytes > 0 ? (
            <ProgressBar value={Math.min(usage.used_bytes, limitBytes)} max={limitBytes} size="xs"
              tone={usage.used_bytes / limitBytes > 0.9 ? 'danger' : usage.used_bytes / limitBytes > 0.75 ? 'warning' : 'gradient'}
              label={<span className="text-xs text-muted">{t('usage_label')}</span>}
              valueText={t('usage', { used: fmtSize(usage.used_bytes), limit: fmtSize(limitBytes) })} showValue />
          ) : (
            <p className="text-xs text-muted">{t('usage_label')} · {t('usage_unlimited', { used: fmtSize(usage.used_bytes) })}</p>
          )}
        </div>
      )}

      {isLoading ? (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{[0, 1, 2].map(i => <Skeleton key={i} className="h-36 rounded-card" />)}</div>
      ) : files.length === 0 ? (
        <EmptyState size="sm" icon={FolderOpenIcon} title={t('empty_title')} description={t('empty_desc')} />
      ) : (
        <>
          <div className="-mx-1 overflow-x-auto px-1">
            <Tabs variant="segmented" size="sm" value={filter} onChange={id => setFilter(id as typeof filter)} aria-label={t('f_category')} idPrefix="files-filter"
              tabs={[{ id: 'all', label: t('filter_all'), count: counts.all },
                ...FILE_CATEGORIES.filter(c => counts[c]).map(c => ({ id: c, label: t(`cat_${c}` as 'cat_image'), count: counts[c] }))]} />
          </div>
          {shown.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">{t('no_results')}</p>
          ) : (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label={t('files_count', { n: fmtNumber(files.length) })}>
              {shown.map(f => {
                const kind = previewKind(f.mime_type)
                const Icon = KIND_ICON[kind]
                return (
                  <li key={f.id} className="group relative flex flex-col overflow-hidden rounded-card border border-line bg-surface transition hover:border-line-strong hover:shadow-sm">
                    <button type="button" onClick={() => setPreview(f)} className="relative block h-24 w-full overflow-hidden bg-surface-2 text-start" aria-label={`${t('preview')}: ${f.name}`}>
                      {kind === 'image' ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={url(f)} alt="" loading="lazy" className="h-full w-full object-cover transition group-hover:scale-[1.03]" />
                      ) : (
                        <span className={cn('absolute inset-0 m-auto flex h-11 w-11 items-center justify-center rounded-xl', KIND_TINT[kind])}>
                          <Icon className="h-6 w-6" aria-hidden="true" />
                        </span>
                      )}
                    </button>
                    <div className="flex min-w-0 flex-1 flex-col gap-1 p-2.5">
                      <div className="flex items-start gap-1">
                        <p className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink" title={f.name} dir="auto">{f.name}</p>
                        <Dropdown label={tc('open')} align="end" width="w-48"
                          trigger={<EllipsisVerticalIcon className="h-5 w-5 text-muted" aria-hidden="true" />}
                          triggerClassName="-me-1 h-7 w-7 justify-center hover:bg-surface-3"
                          items={[
                            { label: t('preview'), icon: EyeIcon, onClick: () => setPreview(f) },
                            { label: t('download'), icon: ArrowDownTrayIcon, href: url(f, false) },
                            ...portalShare.menuItems(f.id),
                            ...(canEdit ? [
                              { label: t('edit'), icon: PencilSquareIcon, onClick: () => setEditing(f) },
                              { label: t('delete'), icon: TrashIcon, onClick: () => setToDelete(f), danger: true, divider: true },
                            ] : []),
                          ]} />
                      </div>
                      <p className="text-[11px] text-muted tabular">{f.size_bytes ? `${fmtSize(f.size_bytes)} · ` : ''}{fmtDate(f.created_at)}</p>
                      <div className="mt-auto flex flex-wrap gap-1 pt-1">
                        <Badge size="sm" tone="neutral">{t(`cat_${f.category}` as 'cat_image')}</Badge>
                        {f.source !== 'upload' && <Badge size="sm" tone={SOURCE_TONE[f.source]}>{t(`src_${f.source}` as 'src_chat')}</Badge>}
                        {portalShare.available && portalShare.isShared(f.id) && <Badge size="sm" tone="brand">{portalShare.badgeLabel}</Badge>}
                      </div>
                      {f.note && <p className="line-clamp-2 text-[11px] text-body" dir="auto">{f.note}</p>}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}

      <Modal open={!!preview} onClose={() => setPreview(null)} title={preview?.name} size="xl"
        footer={preview && (
          <>
            <Button variant="secondary" href={url(preview)} external icon={EyeIcon}>{t('open_new')}</Button>
            <Button href={url(preview, false)} icon={ArrowDownTrayIcon}>{t('download')}</Button>
          </>
        )}>
        {preview && (previewKind(preview.mime_type) === 'image' ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url(preview)} alt={preview.name} className="mx-auto max-h-[65vh] rounded-card object-contain" />
        ) : previewKind(preview.mime_type) === 'pdf' ? (
          <iframe src={url(preview)} title={preview.name} className="h-[65vh] w-full rounded-card border border-line bg-white" />
        ) : (
          <EmptyState size="sm" icon={DocumentIcon} title={t('no_preview')} />
        ))}
      </Modal>

      {editing && <EditFileModal file={editing} saving={saveMut.isLoading} onClose={() => setEditing(null)} onSave={v => saveMut.mutate({ id: editing.id, ...v })} />}

      <ConfirmDialog destructive open={!!toDelete} onClose={() => setToDelete(null)} onConfirm={() => { if (toDelete) deleteMut.mutate(toDelete.id) }}
        title={t('delete_title')} description={toDelete ? t('delete_desc', { name: toDelete.name }) : undefined}
        confirmLabel={t('delete')} loading={deleteMut.isLoading} />
    </div>
  )
}

function EditFileModal({ file, saving, onClose, onSave }: { file: LibraryFile; saving: boolean; onClose: () => void; onSave: (v: { name: string; category: FileCategory; note: string }) => void }) {
  const { t } = useT(messages)
  const { t: ta } = useT(commonA)
  const [name, setName] = useState(file.name)
  const [category, setCategory] = useState<FileCategory>(file.category)
  const [note, setNote] = useState(file.note || '')
  const submit = () => { if (name.trim()) onSave({ name: name.trim(), category, note }) }
  return (
    <Modal open onClose={onClose} title={t('edit')} icon={PencilSquareIcon}
      footer={<>
        <Button variant="secondary" onClick={onClose}>{ta('cancel')}</Button>
        <Button loading={saving} disabled={!name.trim()} onClick={submit}>{ta('save')}</Button>
      </>}>
      <form className="flex flex-col gap-4" onSubmit={e => { e.preventDefault(); submit() }}>
        <Field label={t('f_name')} required><Input value={name} maxLength={200} onChange={e => setName(e.target.value)} dir="auto" /></Field>
        <Field label={t('f_category')}>
          <Select value={category} onChange={e => setCategory(e.target.value as FileCategory)}
            options={FILE_CATEGORIES.map(c => ({ value: c, label: t(`cat_${c}` as 'cat_image') }))} />
        </Field>
        <Field label={t('f_note')}><Input value={note} maxLength={500} placeholder={t('f_note_ph')} onChange={e => setNote(e.target.value)} dir="auto" /></Field>
      </form>
    </Modal>
  )
}
