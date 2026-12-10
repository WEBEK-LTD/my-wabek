import { useMemo, useRef, useState } from 'react'
import { useMutation, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  BoldIcon, ChatBubbleLeftEllipsisIcon, H2Icon, ItalicIcon, LinkIcon, ListBulletIcon, NumberedListIcon, TrashIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, Card, Field, Input, PageHeader, Select, Switch, Tabs, Textarea, Tooltip, cn } from '@/components/ui'
import { apiError } from '@/components/analytics/format'
import { useT } from '@/lib/i18n-local'
import { slugify } from '@/lib/crm-support/kb-search'
import messages from '@/locales/dashboard/crm-support/kb'
import crm from '@/locales/dashboard/crm-support/common'
import common from '@/locales/dashboard/common-a'
import { KbArticleBody } from './KbArticleBody'
import { KB_LANGS, langDir, type KbArticle, type KbCategory, type KbLang } from './types'

interface Form {
  title: string
  slug: string
  body: string
  language: KbLang
  category_id: string
  tags: string
  published: boolean
  is_public: boolean
  use_for_ai: boolean
}

const toForm = (a: KbArticle | null, lang: KbLang): Form => ({
  title: a?.title || '',
  slug: a?.slug || '',
  body: a?.body || '',
  language: a?.language || lang,
  category_id: a?.category_id || '',
  tags: (a?.tags || []).join(', '),
  published: a ? a.status === 'published' : false,
  is_public: a?.is_public ?? true,
  use_for_ai: a?.use_for_ai ?? true,
})

type Wrap = { before: string; after?: string; line?: boolean; placeholder?: string }

export function ArticleEditor({ article, categories, canEdit, onDone, onDelete }: {
  article: KbArticle | null
  categories: KbCategory[]
  canEdit: boolean
  onDone: () => void
  onDelete: (a: KbArticle) => void
}) {
  const { t, fmtNumber, lang } = useT(messages)
  const { t: tx } = useT(crm)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const initial = useMemo(() => toForm(article, (KB_LANGS as string[]).includes(lang) ? lang as KbLang : 'en'), [article, lang])
  const [form, setForm] = useState<Form>(initial)
  const [mode, setMode] = useState<'write' | 'preview'>('write')
  const [touched, setTouched] = useState(false)
  const area = useRef<HTMLTextAreaElement | null>(null)
  const dirty = JSON.stringify(form) !== JSON.stringify(initial)
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm(f => ({ ...f, [k]: v }))
  const words = form.body.trim() ? form.body.trim().split(/\s+/).length : 0
  const dir = langDir(form.language)

  const save = useMutation(
    (publish: boolean | null) => {
      const body = {
        title: form.title.trim(), slug: form.slug.trim() || undefined, body: form.body, language: form.language,
        category_id: form.category_id || null,
        tags: form.tags.split(/[,،]/).map(s => s.trim()).filter(Boolean),
        status: (publish ?? form.published) ? 'published' : 'draft',
        is_public: form.is_public, use_for_ai: form.use_for_ai,
      }
      return article ? axios.put(`/api/crm/kb/articles/${article.id}`, body) : axios.post('/api/crm/kb/articles', body)
    },
    {
      onSuccess: () => {
        qc.invalidateQueries('crm-kb-articles')
        toast.success(article ? t('saved') : t('created'))
        onDone()
      },
      onError: (e: unknown) => void toast.error(apiError(e, t('save_failed'))),
    },
  )

  const submit = (publish: boolean | null) => {
    setTouched(true)
    if (!form.title.trim()) return
    save.mutate(publish)
  }

  /** Wrap the selection (or insert a placeholder) with Markdown syntax. */
  const apply = ({ before, after = '', line, placeholder = '' }: Wrap) => {
    const el = area.current
    if (!el) return
    const { selectionStart: s, selectionEnd: e, value } = el
    let start = s
    if (line) start = value.lastIndexOf('\n', s - 1) + 1
    const selected = value.slice(start, e) || placeholder
    const inserted = line
      ? selected.split('\n').map((l, i) => before.replace('1.', `${i + 1}.`) + l).join('\n')
      : before + selected + after
    const next = value.slice(0, start) + inserted + value.slice(e)
    set('body', next)
    requestAnimationFrame(() => {
      el.focus()
      const caret = start + inserted.length - (line ? 0 : after.length)
      el.setSelectionRange(line ? start + inserted.length : start + before.length, line ? start + inserted.length : caret)
    })
  }

  const tools: { icon: React.ElementType; label: string; wrap: Wrap }[] = [
    { icon: H2Icon, label: t('tb_heading'), wrap: { before: '## ', line: true } },
    { icon: BoldIcon, label: t('tb_bold'), wrap: { before: '**', after: '**', placeholder: t('tb_bold') } },
    { icon: ItalicIcon, label: t('tb_italic'), wrap: { before: '_', after: '_', placeholder: t('tb_italic') } },
    { icon: ListBulletIcon, label: t('tb_list'), wrap: { before: '- ', line: true } },
    { icon: NumberedListIcon, label: t('tb_numbered'), wrap: { before: '1. ', line: true } },
    { icon: ChatBubbleLeftEllipsisIcon, label: t('tb_quote'), wrap: { before: '> ', line: true } },
    { icon: LinkIcon, label: t('tb_link'), wrap: { before: '[', after: '](https://)', placeholder: t('link_text') } },
  ]

  const readOnly = !canEdit
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        back={{ href: '/dashboard/knowledge-base', label: t('back') }}
        eyebrow={tx('eyebrow')}
        title={article ? t('editor_edit') : t('editor_new')}
        actions={canEdit && (
          <>
            {dirty && <Badge tone="warning" dot>{t('unsaved')}</Badge>}
            <Button variant="secondary" onClick={onDone}>{dirty ? t('discard') : tc('cancel')}</Button>
            {!form.published && <Button variant="secondary" loading={save.isLoading && save.variables === null} onClick={() => submit(null)}>{t('save')}</Button>}
            <Button loading={save.isLoading && save.variables !== null} onClick={() => submit(true)}>{form.published ? t('save') : t('save_publish')}</Button>
          </>
        )}
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card padding="lg" className="flex min-w-0 flex-col gap-5">
          <Field label={t('f_title')} required error={touched && !form.title.trim() ? t('title_required') : undefined}>
            <Input value={form.title} maxLength={200} placeholder={t('f_title_ph')} dir={dir} readOnly={readOnly}
              onChange={e => set('title', e.target.value)} autoFocus={!article} />
          </Field>
          <Field label={t('f_slug')} hint={t('f_slug_hint')}>
            <Input value={form.slug} maxLength={80} placeholder={slugify(form.title) || 'delivery-times'} readOnly={readOnly} dir="ltr"
              className="font-mono text-[13px]" startAdornment={<span className="font-mono text-xs text-muted">/</span>}
              onChange={e => set('slug', e.target.value.replace(/\s+/g, '-'))} />
          </Field>

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-medium text-ink">{t('f_body')}</span>
              <Tabs variant="segmented" size="sm" value={mode} onChange={v => setMode(v as 'write' | 'preview')} idPrefix="kb-body" aria-label={t('f_body')}
                tabs={[{ id: 'write', label: t('write') }, { id: 'preview', label: t('preview') }]} />
            </div>
            {mode === 'write' ? (
              <div className="overflow-hidden rounded-card border border-line-strong bg-surface focus-within:border-brand-teal focus-within:ring-2 focus-within:ring-brand-teal/20">
                {!readOnly && (
                  <div className="flex flex-wrap items-center gap-0.5 border-b border-line-soft bg-surface-2 px-2 py-1.5" role="toolbar" aria-label={t('f_body')}>
                    {tools.map(tool => (
                      <Tooltip key={tool.label} content={tool.label}>
                        <Button type="button" size="icon-sm" variant="ghost" icon={tool.icon} aria-label={tool.label} onClick={() => apply(tool.wrap)} />
                      </Tooltip>
                    ))}
                    <span className="ms-auto px-2 text-xs text-muted tabular">{t('words', { n: fmtNumber(words) })}</span>
                  </div>
                )}
                <textarea ref={area} value={form.body} onChange={e => set('body', e.target.value)} readOnly={readOnly}
                  rows={16} maxLength={50000} dir={dir} placeholder={t('f_body_ph')} aria-label={t('f_body')}
                  className="block min-h-[320px] w-full resize-y border-0 bg-transparent px-4 py-3 font-mono text-[13.5px] leading-relaxed text-ink placeholder:text-muted focus:outline-none focus:ring-0" />
              </div>
            ) : (
              <div className="min-h-[320px] rounded-card border border-line bg-surface px-5 py-4">
                {form.body.trim()
                  ? <>{form.title && <h1 className="mb-3 text-xl font-bold text-ink" dir={dir}>{form.title}</h1>}<KbArticleBody markdown={form.body} dir={dir} /></>
                  : <p className="text-sm text-muted">{t('preview_empty')}</p>}
              </div>
            )}
          </div>
        </Card>

        <div className="flex flex-col gap-5">
          <Card padding="md" className="flex flex-col gap-4">
            <h2 className="text-[15px] font-semibold text-ink">{t('publishing')}</h2>
            <Switch checked={form.published} onChange={v => set('published', v)} disabled={readOnly} label={t('f_status')} description={t('f_status_hint')} />
            <Switch checked={form.is_public} onChange={v => set('is_public', v)} disabled={readOnly} label={t('f_public')} description={t('f_public_hint')} />
            <Switch checked={form.use_for_ai} onChange={v => set('use_for_ai', v)} disabled={readOnly} label={t('f_ai')} description={t('f_ai_hint')} />
          </Card>
          <Card padding="md" className="flex flex-col gap-4">
            <Field label={t('f_language')}>
              <Select value={form.language} disabled={readOnly} onChange={e => set('language', e.target.value as KbLang)}
                options={KB_LANGS.map(l => ({ value: l, label: t(`lang_${l}` as 'lang_en') }))} />
            </Field>
            <Field label={t('f_category')}>
              <Select value={form.category_id} disabled={readOnly} onChange={e => set('category_id', e.target.value)}
                options={[{ value: '', label: t('uncategorised') }, ...categories.map(c => ({ value: c.id, label: c.name }))]} />
            </Field>
            <Field label={t('f_tags')} hint={t('f_tags_hint')}>
              <Textarea rows={2} value={form.tags} readOnly={readOnly} placeholder={t('f_tags_ph')} onChange={e => set('tags', e.target.value)} />
            </Field>
          </Card>
          {article && canEdit && (
            <Button variant="danger-soft" icon={TrashIcon} onClick={() => onDelete(article)} className={cn('self-start')}>{tc('delete')}</Button>
          )}
        </div>
      </div>
    </div>
  )
}
