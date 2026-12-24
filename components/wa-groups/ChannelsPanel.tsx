// WhatsApp Channels (newsletters) the number administers: add by link, post, recent posts.
import { useRef, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useQuery } from 'react-query'
import { ArrowPathIcon, MegaphoneIcon, PaperClipIcon, PlusIcon, TrashIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { Avatar, Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, Skeleton, Textarea } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { SectionHeader } from '@/components/growth/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/groups'
import { canPostToChannel, MAX_TEXT } from '@/lib/wa-groups/core'
import { groupsError, type Channel } from './shared'
import { fileRefusal, uploadErrorText, uploadMedia, type UploadedMedia } from '@/components/inbox/uploadMedia'
import { acceptTypes, mediaKind, mimeOfFile } from '@/lib/media-types'

export function ChannelsPanel({ instanceId, canEdit, connected }: { instanceId: string; canEdit: boolean; connected: boolean }) {
  const { t } = useT(messages)
  const [ref, setRef] = useState('')
  const [adding, setAdding] = useState(false)
  const { data, isLoading, error, refetch } = useQuery<{ channels: Channel[] }>(['wa-channels', instanceId],
    () => axios.get('/api/wa-groups/newsletters', { params: { instance_id: instanceId } }).then(r => r.data))
  const add = async () => {
    setAdding(true)
    try { await axios.post('/api/wa-groups/newsletters', { instance_id: instanceId, ref: ref.trim() }); toast.success(t('channel_added')); setRef(''); refetch() }
    catch (e) { toast.error(groupsError(e)) } finally { setAdding(false) }
  }
  const channels = data?.channels || []
  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
      <div className="flex min-w-0 flex-col gap-4">
        {error ? <Card><LoadError description={groupsError(error)} onRetry={() => refetch()} /></Card>
          : isLoading ? <Card><Skeleton className="h-40 w-full rounded-xl" /></Card>
          : channels.length === 0 ? <EmptyState variant="card" icon={MegaphoneIcon} title={t('channels_empty_title')} description={t('channels_empty_desc')} />
          : channels.map(c => <ChannelCard key={c.id} channel={c} canEdit={canEdit && connected} onChange={() => refetch()} />)}
      </div>
      {canEdit && (
        <Card padding="none" className="xl:sticky xl:top-20">
          <SectionHeader title={t('add_channel')} subtitle={t('channels_desc')} icon={PlusIcon} />
          <form className="flex flex-col gap-3 p-5" onSubmit={e => { e.preventDefault(); if (ref.trim()) add() }}>
            <Field label={t('channel_ref')} hint={t('channel_ref_hint')}>
              <Input dir="ltr" value={ref} onChange={e => setRef(e.target.value)} placeholder={t('channel_ref_ph')} disabled={!connected} />
            </Field>
            <Button type="submit" icon={PlusIcon} loading={adding} disabled={!ref.trim() || !connected}>{t('add')}</Button>
          </form>
        </Card>
      )}
    </div>
  )
}

function ChannelCard({ channel: c, canEdit, onChange }: { channel: Channel; canEdit: boolean; onChange: () => void }) {
  const { t, fmtNumber, fmtRelative } = useT(messages)
  const [text, setText] = useState('')
  const [att, setAtt] = useState<UploadedMedia | null>(null)
  const [busy, setBusy] = useState<'' | 'post' | 'upload' | 'refresh'>('')
  const [confirm, setConfirm] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const admin = canPostToChannel(c.role)
  const roleLabel = c.role === 'OWNER' || c.role === 'ADMIN' ? t(`role_${c.role}`) : t('role_other')

  const pick = async (f: File | undefined) => {
    if (!f) return
    if (fileRef.current) fileRef.current.value = '' // the same file can be chosen again
    if (!['image', 'video'].includes(mediaKind(mimeOfFile(f.name, f.type) || f.type))) { toast.error(t('image_only')); return }
    const refusal = fileRefusal(f)
    if (refusal) { toast.error(refusal, { duration: 8000 }); return }
    setBusy('upload')
    try { setAtt(await uploadMedia(f)) } catch (e) { toast.error(uploadErrorText(e), { duration: 8000 }) } finally { setBusy('') }
  }
  const post = async () => {
    setBusy('post')
    try {
      await axios.post(`/api/wa-groups/newsletters/${c.id}/posts`, { text: text.trim(), ...(att ? { media_url: att.url, media_type: att.type, media_mime_type: att.mimeType } : {}) })
      toast.success(t('posted')); setText(''); setAtt(null); onChange()
    } catch (e) { toast.error(groupsError(e, t('err_send_failed'))); onChange() } finally { setBusy('') }
  }
  const refresh = async () => {
    setBusy('refresh')
    try { await axios.post('/api/wa-groups/newsletters', { id: c.id, refresh: true }); onChange() } catch (e) { toast.error(groupsError(e)) } finally { setBusy('') }
  }
  const remove = async () => {
    try { await axios.delete('/api/wa-groups/newsletters', { params: { id: c.id } }); toast.success(t('removed')); onChange() } catch (e) { toast.error(groupsError(e)) }
  }

  return (
    <Card padding="none">
      <div className="flex flex-wrap items-start gap-3 border-b border-line-soft px-5 py-4 sm:px-6">
        <Avatar name={c.name || c.jid} size="md" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate text-[16px] font-semibold text-ink" dir="auto">{c.name || c.jid}</h3>
            <Badge tone={admin ? 'brand' : 'neutral'} size="sm">{roleLabel}</Badge>
          </div>
          <p className="mt-0.5 text-[13px] text-muted">
            {c.subscribers != null && t('followers', { n: fmtNumber(c.subscribers) })}
            {c.invite && <> · <a className="text-link hover:text-link-hover" href={`https://whatsapp.com/channel/${c.invite}`} target="_blank" rel="noopener noreferrer" dir="ltr">whatsapp.com/channel/{c.invite.slice(0, 10)}…</a></>}
          </p>
          {c.description && <p className="mt-1 line-clamp-2 text-[13px] text-body" dir="auto">{c.description}</p>}
        </div>
        {canEdit && (
          <div className="flex gap-1">
            <Button size="icon-sm" variant="ghost" icon={ArrowPathIcon} loading={busy === 'refresh'} aria-label={t('refresh')} onClick={refresh} />
            <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={t('remove')} onClick={() => setConfirm(true)} />
          </div>
        )}
      </div>
      {canEdit && (admin ? (
        <div className="flex flex-col gap-2.5 border-b border-line-soft px-5 py-4 sm:px-6">
          <Textarea rows={3} value={text} maxLength={MAX_TEXT} onChange={e => setText(e.target.value)} placeholder={t('post_ph')} aria-label={t('post_ph')} dir="auto" />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input ref={fileRef} type="file" className="hidden" accept={acceptTypes(['image', 'video'])} onChange={e => pick(e.target.files?.[0])} />
            {att ? (
              <span className="inline-flex max-w-full items-center gap-2 rounded-full border border-line bg-surface-2 py-1 pe-1 ps-3 text-sm text-body">
                <PaperClipIcon className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="truncate" dir="auto">{att.filename}</span>
                <Button size="icon-sm" variant="ghost" icon={XMarkIcon} aria-label={t('attach_remove')} onClick={() => setAtt(null)} />
              </span>
            ) : <Button size="sm" variant="ghost" icon={PaperClipIcon} loading={busy === 'upload'} onClick={() => fileRef.current?.click()}>{t('attach')}</Button>}
            <Button size="sm" icon={MegaphoneIcon} loading={busy === 'post'} disabled={!text.trim() && !att} onClick={post}>{t('post')}</Button>
          </div>
        </div>
      ) : <p className="border-b border-line-soft bg-surface-2 px-5 py-3 text-[13px] text-muted sm:px-6">{t('not_admin')}</p>)}
      <div className="px-5 py-4 sm:px-6">
        <h4 className="eyebrow mb-2">{t('recent_posts')}</h4>
        {c.posts.length === 0 ? <p className="text-sm text-muted">{t('no_posts')}</p> : (
          <ul className="flex flex-col gap-2.5">
            {c.posts.map(p => (
              <li key={p.id} className="flex items-start justify-between gap-3 rounded-xl bg-surface-2 px-3.5 py-2.5">
                <p className="line-clamp-3 min-w-0 flex-1 whitespace-pre-line text-sm text-body" dir="auto">{p.text || (p.media_url ? `[${t('media')}]` : '—')}</p>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <Badge tone={p.status === 'sent' ? 'success' : 'danger'} size="sm" dot>{t(p.status === 'sent' ? 'st_done' : 'st_failed')}</Badge>
                  <span className="text-[11.5px] text-muted">{fmtRelative(p.created_at)}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={() => { setConfirm(false); remove() }}
        title={t('remove_channel')} description={t('remove_channel_d')} confirmLabel={t('remove')} cancelLabel={t('cancel')} destructive />
    </Card>
  )
}
