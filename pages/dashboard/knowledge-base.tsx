import { useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { BeakerIcon, Cog6ToothIcon, DocumentTextIcon, FolderIcon, PlusIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Button, Card, ConfirmDialog, PageHeader, Skeleton, Tabs } from '@/components/ui'
import { apiError } from '@/components/analytics/format'
import { CrmErrorState } from '@/components/crm-support/StateViews'
import { ArticleList } from '@/components/crm-support/kb/ArticleList'
import { ArticleEditor } from '@/components/crm-support/kb/ArticleEditor'
import { CategoriesPanel } from '@/components/crm-support/kb/CategoriesPanel'
import { TestPanel } from '@/components/crm-support/kb/TestPanel'
import { SettingsPanel } from '@/components/crm-support/kb/SettingsPanel'
import type { KbArticle, KbListResponse } from '@/components/crm-support/kb/types'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-support/kb'
import crm from '@/locales/dashboard/crm-support/common'
import common from '@/locales/dashboard/common-a'

type TabId = 'articles' | 'categories' | 'test' | 'settings'
const TABS: TabId[] = ['articles', 'categories', 'test', 'settings']

export default function KnowledgeBasePage() {
  const { t } = useT(messages)
  const { t: tx } = useT(crm)
  const { t: tc } = useT(common)
  const router = useRouter()
  const qc = useQueryClient()
  const canEdit = usePermissions().can('support', 'edit')

  const tab: TabId = TABS.includes(router.query.tab as TabId) ? router.query.tab as TabId : 'articles'
  const articleParam = typeof router.query.article === 'string' ? router.query.article : null
  const setQuery = (q: Record<string, string | undefined>) => {
    const next = { ...router.query, ...q }
    Object.keys(next).forEach(k => next[k] === undefined && delete next[k])
    router.push({ pathname: router.pathname, query: next }, undefined, { shallow: true, scroll: true })
  }

  const { data, isLoading, error, refetch } = useQuery<KbListResponse>('crm-kb-articles',
    () => axios.get('/api/crm/kb/articles').then(r => r.data), { retry: false })
  const articles = data?.articles || []
  const categories = data?.categories || []
  const limit = data?.limit ?? -1
  const atLimit = limit >= 0 && articles.length >= limit

  const [toDelete, setToDelete] = useState<KbArticle | null>(null)
  const remove = useMutation((id: string) => axios.delete(`/api/crm/kb/articles/${id}`), {
    onSuccess: () => {
      qc.invalidateQueries('crm-kb-articles'); setToDelete(null); toast.success(t('deleted'))
      if (articleParam) setQuery({ article: undefined })
    },
    onError: (e: unknown) => void toast.error(apiError(e, t('delete_failed'))),
  })

  const editing: KbArticle | 'new' | null = articleParam === 'new' ? 'new' : articleParam ? articles.find(a => a.id === articleParam) || null : null
  // A link to an article that no longer exists falls back to the list.
  useEffect(() => { if (data && articleParam && articleParam !== 'new' && !editing) setQuery({ article: undefined }) }, [data, articleParam]) // eslint-disable-line react-hooks/exhaustive-deps

  const newArticle = () => {
    if (atLimit) return void toast.error(`${t('limit_reached')} — ${t('limit_reached_desc')}`)
    setQuery({ article: 'new', tab: undefined })
  }

  return (
    <DashboardLayout title={t('page_title')}>
      {editing && data ? (
        <ArticleEditor key={editing === 'new' ? 'new' : editing.id} article={editing === 'new' ? null : editing} categories={categories}
          canEdit={canEdit} onDone={() => setQuery({ article: undefined })} onDelete={a => setToDelete(a)} />
      ) : (
        <div className="flex flex-col gap-6">
          <PageHeader eyebrow={tx('eyebrow')} title={t('title')} description={t('description')}
            actions={canEdit && !error && <Button icon={PlusIcon} onClick={newArticle} disabled={isLoading}>{t('new_article')}</Button>}>
            <Tabs idPrefix="kb" value={tab} onChange={id => setQuery({ tab: id === 'articles' ? undefined : id })} aria-label={t('title')}
              tabs={[
                { id: 'articles', label: t('tab_articles'), icon: DocumentTextIcon, count: data ? articles.length : undefined },
                { id: 'categories', label: t('tab_categories'), icon: FolderIcon, count: data ? categories.length : undefined },
                { id: 'test', label: t('tab_test'), icon: BeakerIcon },
                { id: 'settings', label: t('tab_settings'), icon: Cog6ToothIcon },
              ]} />
          </PageHeader>

          <div id={`kb-panel-${tab}`} role="tabpanel" aria-labelledby={`kb-tab-${tab}`}>
            {error ? (
              <Card><CrmErrorState error={error} onRetry={() => refetch()} /></Card>
            ) : tab === 'settings' ? (
              <SettingsPanel canEdit={canEdit} />
            ) : isLoading || !data ? (
              <div className="flex flex-col gap-4">
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[0, 1, 2, 3].map(i => <Card key={i}><Skeleton lines={2} /></Card>)}</div>
                <Card><Skeleton lines={6} /></Card>
              </div>
            ) : tab === 'categories' ? (
              <CategoriesPanel categories={categories} articles={articles} canEdit={canEdit} />
            ) : tab === 'test' ? (
              <TestPanel />
            ) : (
              <ArticleList articles={articles} categories={categories} limit={limit} canEdit={canEdit}
                onNew={newArticle} onEdit={a => setQuery({ article: a.id, tab: undefined })} onDelete={setToDelete} />
            )}
          </div>
        </div>
      )}

      <ConfirmDialog destructive open={!!toDelete} onClose={() => setToDelete(null)} onConfirm={() => { if (toDelete) remove.mutate(toDelete.id) }}
        title={t('delete_title')} description={toDelete ? t('delete_desc', { name: toDelete.title }) : undefined}
        confirmLabel={tc('delete')} cancelLabel={tc('cancel')} loading={remove.isLoading} />
    </DashboardLayout>
  )
}
