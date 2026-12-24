// AI videos → Templates: grid of templates, test video, delete / archive.
import { useEffect, useState } from 'react'
import { useMutation, useQueryClient, type UseQueryResult } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { BeakerIcon, ExclamationTriangleIcon, FilmIcon, PencilSquareIcon, PlusIcon, SparklesIcon, TrashIcon, VideoCameraIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, Modal, Skeleton, Switch } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/voice-video/video'
import common from '@/locales/dashboard/voice-video/common'
import { errorField, OVERVIEW_KEY, useVvErrorText } from '../shared'
import type { VideoTemplate } from './types'

function TestVideoModal({ template, onClose }: { template: VideoTemplate | null; onClose: () => void }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const err = useVvErrorText()
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [send, setSend] = useState(true)
  const [bad, setBad] = useState<string | null>(null)
  useEffect(() => { if (template) { setName(''); setPhone(''); setSend(true) } }, [template])
  useEffect(() => { setBad(null) }, [template, name, phone])
  const make = useMutation(() => axios.post('/api/ai-videos/videos', { template_id: template?.id, name: name.trim(), phone: phone.trim() || undefined, send: !!phone.trim() && send }), {
    onSuccess: () => { toast.success(t('tv_created')); qc.invalidateQueries('ai-videos'); qc.invalidateQueries(OVERVIEW_KEY); onClose() },
    onError: (e: unknown) => { setBad(errorField(e)); toast.error(err(e)) },
  })
  return (
    <Modal open={!!template} onClose={onClose} icon={BeakerIcon} title={t('tv_title')} description={`${template?.name || ''} · ${t('tv_desc')}`}
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button disabled={!name.trim()} loading={make.isLoading} onClick={() => make.mutate()}>{t('tv_create')}</Button></>}>
      <div className="flex flex-col gap-4">
        <Field label={t('tv_name')} error={bad === 'name' ? tc('err_invalid_field') : undefined} required><Input value={name} onChange={e => setName(e.target.value)} maxLength={80} dir="auto" /></Field>
        <Field label={t('tv_phone')} error={bad === 'phone' ? t('bad_phone') : undefined}><Input value={phone} onChange={e => setPhone(e.target.value)} dir="ltr" inputMode="tel" placeholder="+971 50 123 4567" /></Field>
        {phone.trim() && <Switch checked={send} onChange={setSend} label={t('tv_send')} />}
      </div>
    </Modal>
  )
}

export function TemplatesTab({ q, canEdit, onNew, onEdit, serviceReady }: {
  q: UseQueryResult<{ templates: VideoTemplate[] }>; canEdit: boolean; onNew: () => void; onEdit: (t: VideoTemplate) => void; serviceReady: boolean
}) {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const qc = useQueryClient()
  const err = useVvErrorText()
  const [del, setDel] = useState<VideoTemplate | null>(null)
  const [test, setTest] = useState<VideoTemplate | null>(null)
  const remove = useMutation((x: VideoTemplate) => axios.delete(`/api/ai-videos/templates/${x.id}`).then(r => r.data as { archived: boolean }), {
    onSuccess: r => { toast.success(r.archived ? t('archived_tpl') : t('deleted_tpl')); setDel(null); qc.invalidateQueries('ai-templates') },
    onError: (e: unknown) => { toast.error(err(e)) },
  })
  if (q.isLoading) return <Card><Skeleton lines={6} /></Card>
  if (q.isError) return <Card><LoadError onRetry={() => q.refetch()} /></Card>
  const list = q.data?.templates || []
  if (!list.length) {
    return <EmptyState variant="card" icon={FilmIcon} title={t('tpl_empty_title')} description={t('tpl_empty_desc')} action={canEdit ? <Button icon={PlusIcon} onClick={onNew}>{t('new_template')}</Button> : undefined} />
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {list.map(x => {
        const incomplete = x.kind === 'overlay' && (!x.base_video_path || !serviceReady)
        return (
          <Card key={x.id} className="flex flex-col gap-4">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-chip text-brand-ink">
                {x.kind === 'overlay' ? <VideoCameraIcon className="h-5 w-5" aria-hidden="true" /> : <SparklesIcon className="h-5 w-5" aria-hidden="true" />}
              </span>
              <div className="min-w-0 flex-1">
                <h3 className="truncate font-semibold text-ink" dir="auto">{x.name}</h3>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  <Badge size="sm" tone="neutral">{x.kind === 'overlay' ? t('kind_overlay') : t('kind_avatar')}</Badge>
                  {x.kind === 'avatar' && <Badge size="sm" tone="violet">{x.provider === 'heygen' ? 'HeyGen' : x.provider === 'did' ? 'D-ID' : 'Synthesia'}</Badge>}
                  {x.kind === 'avatar' && <Badge size="sm" tone="violet">{t('ai_label')}</Badge>}
                  <Badge size="sm" tone="brand">{t(`lang_${x.language}`)}</Badge>
                  {x.seconds ? <Badge size="sm" tone="neutral">{t('secs', { n: Math.round(x.seconds) })}</Badge> : null}
                </div>
              </div>
            </div>
            {x.kind === 'overlay' && !x.base_video_path && <p className="flex items-center gap-1.5 text-xs text-warning"><ExclamationTriangleIcon className="h-4 w-4" aria-hidden="true" />{t('no_base')}</p>}
            <p className="text-sm text-muted">{t('t_stats', { videos: fmtNumber(x.stats?.videos ?? 0), sent: fmtNumber(x.stats?.sent ?? 0), viewed: fmtNumber(x.stats?.viewed ?? 0) })}</p>
            {canEdit && (
              <div className="mt-auto flex flex-wrap gap-2 border-t border-line-soft pt-3">
                <Button size="sm" variant="secondary" icon={PencilSquareIcon} onClick={() => onEdit(x)}>{tc('edit')}</Button>
                <Button size="sm" variant="ghost" icon={BeakerIcon} disabled={incomplete} onClick={() => setTest(x)}>{t('test_video')}</Button>
                <Button size="sm" variant="ghost" icon={TrashIcon} onClick={() => setDel(x)}>{tc('delete')}</Button>
              </div>
            )}
          </Card>
        )
      })}
      <TestVideoModal template={test} onClose={() => setTest(null)} />
      <ConfirmDialog open={!!del} onClose={() => setDel(null)} onConfirm={() => { if (del) remove.mutate(del) }} loading={remove.isLoading} destructive
        title={t('delete_tpl_title')} description={t('delete_tpl_desc')} confirmLabel={tc('delete')} />
    </div>
  )
}
