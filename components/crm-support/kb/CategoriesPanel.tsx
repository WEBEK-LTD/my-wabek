import { useState } from 'react'
import { useMutation, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { CheckIcon, FolderIcon, PencilSquareIcon, PlusIcon, TrashIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, Input, Tooltip } from '@/components/ui'
import { apiError } from '@/components/analytics/format'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-support/kb'
import common from '@/locales/dashboard/common-a'
import type { KbArticle, KbCategory } from './types'

export function CategoriesPanel({ categories, articles, canEdit }: { categories: KbCategory[]; articles: KbArticle[]; canEdit: boolean }) {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)
  const [toDelete, setToDelete] = useState<KbCategory | null>(null)
  const done = () => qc.invalidateQueries('crm-kb-articles')

  const create = useMutation((n: string) => axios.post('/api/crm/kb/categories', { name: n }), {
    onSuccess: () => { setName(''); done(); toast.success(t('cat_created')) },
    onError: (e: unknown) => void toast.error(apiError(e, t('cat_failed'))),
  })
  const rename = useMutation((c: { id: string; name: string }) => axios.put(`/api/crm/kb/categories/${c.id}`, { name: c.name }), {
    onSuccess: () => { setEditing(null); done(); toast.success(t('cat_saved')) },
    onError: (e: unknown) => void toast.error(apiError(e, t('cat_failed'))),
  })
  const remove = useMutation((id: string) => axios.delete(`/api/crm/kb/categories/${id}`), {
    onSuccess: () => { setToDelete(null); done(); toast.success(t('cat_deleted')) },
    onError: (e: unknown) => void toast.error(apiError(e, t('cat_failed'))),
  })

  const countOf = (id: string) => articles.filter(a => a.category_id === id).length

  return (
    <Card padding="none">
      <CardHeader className="px-5 pt-5 sm:px-6" icon={FolderIcon} title={t('cats_title')} subtitle={t('cats_desc')} />
      {canEdit && (
        <form className="flex gap-2 px-5 pt-4 sm:px-6" onSubmit={e => { e.preventDefault(); if (name.trim()) create.mutate(name.trim()) }}>
          <Input value={name} maxLength={80} placeholder={t('cat_name_ph')} onChange={e => setName(e.target.value)} wrapperClassName="flex-1" aria-label={t('cat_name_ph')} />
          <Button type="submit" icon={PlusIcon} loading={create.isLoading} disabled={!name.trim()}>{t('add_category')}</Button>
        </form>
      )}
      {categories.length === 0 ? (
        <EmptyState size="sm" icon={FolderIcon} title={t('cats_empty')} description={canEdit ? t('cats_empty_desc') : undefined} />
      ) : (
        <ul className="mt-4 divide-y divide-line-soft border-t border-line-soft">
          {categories.map(c => (
            <li key={c.id} className="flex items-center gap-3 px-5 py-3 sm:px-6">
              {editing?.id === c.id ? (
                <form className="flex flex-1 items-center gap-2" onSubmit={e => { e.preventDefault(); if (editing.name.trim()) rename.mutate({ id: c.id, name: editing.name.trim() }) }}>
                  <Input size="sm" value={editing.name} maxLength={80} autoFocus wrapperClassName="flex-1" aria-label={t('rename')}
                    onChange={e => setEditing({ id: c.id, name: e.target.value })} />
                  <Button type="submit" size="icon-sm" icon={CheckIcon} aria-label={tc('save')} loading={rename.isLoading} />
                  <Button type="button" size="icon-sm" variant="ghost" icon={XMarkIcon} aria-label={tc('cancel')} onClick={() => setEditing(null)} />
                </form>
              ) : (
                <>
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-chip text-chip-ink"><FolderIcon className="h-4 w-4" aria-hidden="true" /></span>
                  <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink" dir="auto">{c.name}</span>
                  <Badge size="sm" tone="neutral">{t('cat_articles', { n: fmtNumber(countOf(c.id)) })}</Badge>
                  {canEdit && (
                    <>
                      <Tooltip content={t('rename')}><Button size="icon-sm" variant="ghost" icon={PencilSquareIcon} aria-label={`${t('rename')} — ${c.name}`} onClick={() => setEditing({ id: c.id, name: c.name })} /></Tooltip>
                      <Tooltip content={tc('delete')}><Button size="icon-sm" variant="ghost" icon={TrashIcon} className="hover:text-danger" aria-label={`${tc('delete')} — ${c.name}`} onClick={() => setToDelete(c)} /></Tooltip>
                    </>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog destructive open={!!toDelete} onClose={() => setToDelete(null)} onConfirm={() => { if (toDelete) remove.mutate(toDelete.id) }}
        title={t('cat_delete_title')} description={t('cat_delete_desc')} confirmLabel={tc('delete')} cancelLabel={tc('cancel')} loading={remove.isLoading} />
    </Card>
  )
}
