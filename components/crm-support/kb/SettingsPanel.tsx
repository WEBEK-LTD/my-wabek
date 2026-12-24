import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ArrowTopRightOnSquareIcon, ClipboardDocumentIcon, GlobeAltIcon, SparklesIcon } from '@heroicons/react/24/outline'
import { Button, Card, CardHeader, Field, Input, Skeleton, Switch } from '@/components/ui'
import { CrmErrorState, errorCode } from '@/components/crm-support/StateViews'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-support/kb'
import common from '@/locales/dashboard/common-a'
import type { KbSettings } from './types'

export function SettingsPanel({ canEdit }: { canEdit: boolean }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const { data, isLoading, error, refetch } = useQuery<{ settings: KbSettings }>('crm-kb-settings',
    () => axios.get('/api/crm/kb/settings').then(r => r.data), { retry: false })
  const s = data?.settings
  const [slug, setSlug] = useState('')
  const [title, setTitle] = useState('')
  const [slugError, setSlugError] = useState<string | null>(null)
  // Filled once: a switch that is saved by itself keeps what is being typed.
  const filled = useRef(false)
  useEffect(() => { if (s && !filled.current) { filled.current = true; setSlug(s.kb_public_slug || ''); setTitle(s.kb_public_title || '') } }, [s])

  const save = useMutation((patch: Partial<KbSettings>) => axios.put<{ settings: KbSettings }>('/api/crm/kb/settings', patch).then(r => r.data), {
    onSuccess: (d, sent) => {
      qc.setQueryData('crm-kb-settings', d); toast.success(t('set_saved'))
      if ('kb_public_slug' in sent) { setSlug(d.settings.kb_public_slug || ''); setTitle(d.settings.kb_public_title || ''); setSlugError(null) }
    },
    onError: (e: unknown) => {
      const code = errorCode(e)
      if (code === 'slug_taken') return setSlugError(t('set_slug_taken'))
      if (code === 'invalid_slug') return setSlugError(t('set_slug_invalid'))
      if (code === 'slug_required') return setSlugError(t('set_slug_required'))
      toast.error(t('set_failed'))
    },
  })

  if (error) return <Card><CrmErrorState error={error} onRetry={() => refetch()} /></Card>
  if (isLoading || !s) return <Card><Skeleton lines={5} /></Card>

  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const url = s.public_url || (slug ? `${origin}/help/${slug}` : '')
  const pageChanged = slug !== (s.kb_public_slug || '') || title !== (s.kb_public_title || '')
  const copy = () => navigator.clipboard?.writeText(url).then(() => toast.success(t('copied')), () => toast.error(tc('copy')))

  return (
    <div className="flex flex-col gap-5">
      <Card padding="none">
        <CardHeader className="px-5 pt-5 sm:px-6" icon={SparklesIcon} title={t('set_ai_title')} />
        <div className="px-5 pb-5 pt-4 sm:px-6">
          <Switch checked={s.kb_ai_enabled} disabled={!canEdit || save.isLoading} onChange={v => save.mutate({ kb_ai_enabled: v })}
            label={t('set_ai_label')} description={t('set_ai_desc')} />
        </div>
      </Card>

      <Card padding="none">
        <CardHeader className="px-5 pt-5 sm:px-6" icon={GlobeAltIcon} title={t('set_public_title')} />
        <div className="flex flex-col gap-5 px-5 pb-5 pt-4 sm:px-6">
          <Switch checked={s.kb_public_enabled} disabled={!canEdit || save.isLoading}
            onChange={v => save.mutate(v ? { kb_public_enabled: true, kb_public_slug: slug || null, kb_public_title: title || null } : { kb_public_enabled: false })}
            label={t('set_public_label')} description={t('set_public_desc')} />
          <form className="grid gap-4 md:grid-cols-2" onSubmit={e => { e.preventDefault(); save.mutate({ kb_public_slug: slug || null, kb_public_title: title || null }) }}>
            <Field label={t('set_slug')} hint={t('set_slug_hint')} error={slugError || undefined}>
              <div dir="ltr" className="flex items-center gap-2">
                <span className="shrink-0 font-mono text-[13px] text-muted">/help/</span>
                <Input value={slug} maxLength={40} readOnly={!canEdit} invalid={!!slugError} placeholder="acme" className="font-mono text-[13px]" wrapperClassName="flex-1"
                  onChange={e => { setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '')); setSlugError(null) }} />
              </div>
            </Field>
            <Field label={t('set_page_title')}>
              <Input value={title} maxLength={120} readOnly={!canEdit} placeholder={t('set_page_title_ph')} onChange={e => setTitle(e.target.value)} />
            </Field>
            {canEdit && pageChanged && (
              <div className="md:col-span-2"><Button type="submit" size="sm" loading={save.isLoading}>{tc('save')}</Button></div>
            )}
          </form>
          {s.kb_public_enabled && url && (
            <div className="flex flex-col gap-2 rounded-card border border-line bg-surface-2 p-3 sm:flex-row sm:items-center">
              <code dir="ltr" className="min-w-0 flex-1 truncate font-mono text-[13px] text-ink">{url}</code>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" icon={ClipboardDocumentIcon} onClick={copy}>{t('set_copy')}</Button>
                <Button size="sm" variant="secondary" icon={ArrowTopRightOnSquareIcon} href={url} external target="_blank" rel="noopener noreferrer">{t('set_open')}</Button>
              </div>
            </div>
          )}
        </div>
      </Card>
    </div>
  )
}
