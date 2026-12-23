import { useMemo, useState } from 'react'
import {
  BookOpenIcon, ChatBubbleBottomCenterTextIcon, DocumentTextIcon, EyeIcon, EyeSlashIcon, MagnifyingGlassIcon,
  PencilSquareIcon, PlusIcon, SparklesIcon, TrashIcon, PencilIcon, NoSymbolIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, Card, EmptyState, ProgressBar, SearchInput, Select, StatCard, Tooltip, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import { normalizeText, readableLine } from '@/lib/crm-support/kb-search'
import messages from '@/locales/dashboard/crm-support/kb'
import common from '@/locales/dashboard/common-a'
import { KB_LANGS, langDir, type KbArticle, type KbCategory } from './types'

export function ArticleList({ articles, categories, limit, canEdit, onNew, onEdit, onDelete }: {
  articles: KbArticle[]
  categories: KbCategory[]
  limit: number
  canEdit: boolean
  onNew: () => void
  onEdit: (a: KbArticle) => void
  onDelete: (a: KbArticle) => void
}) {
  const { t, fmtNumber, fmtRelative } = useT(messages)
  const { t: tc } = useT(common)
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [status, setStatus] = useState('')
  const [language, setLanguage] = useState('')

  const catName = useMemo(() => new Map(categories.map(c => [c.id, c.name])), [categories])
  const stats = useMemo(() => ({
    published: articles.filter(a => a.status === 'published').length,
    drafts: articles.filter(a => a.status === 'draft').length,
    aiUses: articles.reduce((s, a) => s + (a.ai_uses || 0), 0),
    views: articles.reduce((s, a) => s + (a.views || 0), 0),
  }), [articles])

  const filtered = useMemo(() => {
    const q = normalizeText(search.trim())
    return articles.filter(a => {
      if (category === 'none' ? a.category_id : category && a.category_id !== category) return false
      if (status && a.status !== status) return false
      if (language && a.language !== language) return false
      if (!q) return true
      return normalizeText(`${a.title} ${a.tags.join(' ')} ${a.body}`).includes(q)
    })
  }, [articles, search, category, status, language])

  const filtering = !!(search || category || status || language)
  const atLimit = limit >= 0 && articles.length >= limit

  if (!articles.length) {
    return (
      <EmptyState variant="card" icon={BookOpenIcon} title={t('empty_title')} description={t('empty_desc')}
        action={canEdit && !atLimit ? <Button icon={PlusIcon} onClick={onNew}>{t('empty_action')}</Button> : undefined} />
    )
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label={t('stat_published')} value={fmtNumber(stats.published)} icon={DocumentTextIcon} />
        <StatCard label={t('stat_drafts')} value={fmtNumber(stats.drafts)} icon={PencilIcon} />
        <StatCard label={t('stat_ai_uses')} value={fmtNumber(stats.aiUses)} icon={SparklesIcon} sub={t('stat_ai_uses_sub')} />
        <StatCard label={t('stat_views')} value={fmtNumber(stats.views)} icon={EyeIcon} />
      </div>

      <Card padding="none">
        <div className="flex flex-col gap-3 border-b border-line-soft px-4 py-4 sm:px-6">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <SearchInput value={search} onChange={setSearch} placeholder={t('search_ph')} aria-label={t('search_aria')} size="sm" wrapperClassName="w-full lg:max-w-sm" />
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:flex lg:flex-1 lg:justify-end [&>*:last-child]:col-span-2 sm:[&>*:last-child]:col-span-1">
              <Select size="sm" aria-label={t('f_category')} value={category} onChange={e => setCategory(e.target.value)}
                options={[{ value: '', label: t('f_all_categories') }, ...categories.map(c => ({ value: c.id, label: c.name })), { value: 'none', label: t('uncategorised') }]} />
              <Select size="sm" aria-label={t('f_status')} value={status} onChange={e => setStatus(e.target.value)}
                options={[{ value: '', label: t('f_all_statuses') }, { value: 'published', label: t('st_published') }, { value: 'draft', label: t('st_draft') }]} />
              <Select size="sm" aria-label={t('f_language')} value={language} onChange={e => setLanguage(e.target.value)}
                options={[{ value: '', label: t('f_all_languages') }, ...KB_LANGS.map(l => ({ value: l, label: t(`lang_${l}` as 'lang_en') }))]} />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
            {limit >= 0 ? (
              <div className="flex min-w-[200px] flex-1 items-center gap-3 sm:max-w-xs">
                <ProgressBar value={Math.min(100, (articles.length / Math.max(limit, 1)) * 100)} tone={atLimit ? 'danger' : 'brand'} size="sm" className="flex-1" />
                <span className="tabular">{t('usage', { n: fmtNumber(articles.length), max: fmtNumber(limit) })}</span>
              </div>
            ) : <span className="tabular">{t('usage_unlimited', { n: fmtNumber(articles.length) })}</span>}
            {filtering && <button type="button" className="text-link hover:text-link-hover" onClick={() => { setSearch(''); setCategory(''); setStatus(''); setLanguage('') }}>{t('clear_filters')}</button>}
          </div>
        </div>

        {filtered.length === 0 ? (
          <EmptyState size="sm" icon={MagnifyingGlassIcon} title={t('no_results')} description={t('no_results_desc')} />
        ) : (
          <ul className="divide-y divide-line-soft">
            {filtered.map(a => {
              const excerpt = readableLine(a.body).slice(0, 180)
              return (
                <li key={a.id} className="group flex flex-col gap-2 px-4 py-4 transition-colors hover:bg-surface-2/60 sm:flex-row sm:items-start sm:gap-4 sm:px-6">
                  <span className={cn('hidden h-10 w-10 shrink-0 items-center justify-center rounded-[12px] sm:flex',
                    a.status === 'published' ? 'bg-chip text-chip-ink' : 'bg-surface-3 text-muted')}>
                    <DocumentTextIcon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <button type="button" onClick={() => onEdit(a)} className="min-w-0 text-start font-semibold text-ink hover:text-link" dir={langDir(a.language)}>
                        <span className="line-clamp-1">{a.title}</span>
                      </button>
                      <Badge size="sm" tone={a.status === 'published' ? 'success' : 'neutral'} dot>{a.status === 'published' ? t('st_published') : t('st_draft')}</Badge>
                      <Badge size="sm" tone="info">{a.language.toUpperCase()}</Badge>
                      {a.category_id && catName.get(a.category_id) && <Badge size="sm" tone="neutral">{catName.get(a.category_id)}</Badge>}
                      {!a.is_public && <Badge size="sm" tone="violet" icon={EyeSlashIcon}>{t('internal')}</Badge>}
                      {!a.use_for_ai && <Badge size="sm" tone="warning" icon={NoSymbolIcon}>{t('ai_off')}</Badge>}
                    </div>
                    {excerpt && <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-muted" dir={langDir(a.language)}>{excerpt}</p>}
                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
                      <span className="inline-flex items-center gap-1 tabular"><ChatBubbleBottomCenterTextIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('ai_uses_n', { n: fmtNumber(a.ai_uses || 0) })}</span>
                      <span className="inline-flex items-center gap-1 tabular"><EyeIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('views_n', { n: fmtNumber(a.views || 0) })}</span>
                      <span>{t('updated_x', { when: fmtRelative(a.updated_at) })}</span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1 self-end sm:self-start">
                    <Tooltip content={canEdit ? tc('edit') : t('preview')}>
                      <Button size="icon-sm" variant="ghost" icon={canEdit ? PencilSquareIcon : EyeIcon} aria-label={t('edit_x', { name: a.title })} onClick={() => onEdit(a)} />
                    </Tooltip>
                    {canEdit && (
                      <Tooltip content={tc('delete')}>
                        <Button size="icon-sm" variant="ghost" icon={TrashIcon} className="hover:text-danger" aria-label={t('delete_x', { name: a.title })} onClick={() => onDelete(a)} />
                      </Tooltip>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </Card>
    </div>
  )
}
