// One message to several groups (paced on the server, within the daily cap).
import { useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { PaperAirplaneIcon, PaperClipIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { Button, Checkbox, Field, Modal, SearchInput, Textarea, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/groups'
import { MAX_GROUPS_PER_SEND, MAX_TEXT } from '@/lib/wa-groups/core'
import { fileRefusal, uploadErrorText, uploadMedia, type UploadedMedia } from '@/components/inbox/uploadMedia'
import mediaMessages from '@/locales/dashboard/media-upload'
import { acceptTypes } from '@/lib/media-types'
import { groupName, groupsError, sendProblem, type Group, type SendJob } from './shared'

export function SendModal({ open, onClose, instanceId, groups, initial, remaining, cap, onSent }: {
  open: boolean; onClose: () => void; instanceId: string; groups: Group[]; initial: string[]
  remaining: number; cap: number; onSent: () => void
}) {
  const { t, fmtNumber } = useT(messages)
  const { t: tm } = useT(mediaMessages)
  const usable = useMemo(() => groups.filter(g => !g.announce || g.is_admin), [groups])
  const [picked, setPicked] = useState<string[]>([])
  const [q, setQ] = useState('')
  const [text, setText] = useState('')
  const [att, setAtt] = useState<UploadedMedia | null>(null)
  const [uploading, setUploading] = useState(false)
  const [saving, setSaving] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  useEffect(() => { if (open) { setPicked(initial.filter(id => usable.some(g => g.id === id))); setText(''); setAtt(null); setQ('') } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const shown = q.trim() ? usable.filter(g => groupName(g).toLowerCase().includes(q.trim().toLowerCase())) : usable
  const toggle = (id: string) => setPicked(p => p.includes(id) ? p.filter(x => x !== id) : p.length >= MAX_GROUPS_PER_SEND ? p : [...p, id])
  // What the search shows, on top of the groups picked before.
  const selectShown = () => setPicked(p => Array.from(new Set([...p, ...shown.map(g => g.id)])).slice(0, MAX_GROUPS_PER_SEND))
  const pick = async (f: File | undefined) => {
    if (!f) return
    if (fileRef.current) fileRef.current.value = '' // the same file can be chosen again
    const refusal = fileRefusal(f)
    if (refusal) { toast.error(refusal, { duration: 8000 }); return }
    setUploading(true)
    try { setAtt(await uploadMedia(f)) } catch (e) { toast.error(uploadErrorText(e), { duration: 8000 }) } finally { setUploading(false) }
  }
  const submit = async () => {
    setSaving(true)
    try {
      const { data } = await axios.post<{ send: SendJob }>('/api/wa-groups/sends', {
        instance_id: instanceId, group_ids: picked, text: text.trim(),
        ...(att ? { media_url: att.url, media_type: att.type, media_mime_type: att.mimeType, media_filename: att.filename } : {}),
      })
      onSent()
      // The first group is tried at once: the text stays here when nothing was sent.
      if (data.send.status === 'failed') { toast.error(sendProblem(data.send) || t('err_send_failed'), { duration: 7000 }); return }
      toast.success(t(data.send.status === 'done' && picked.length === 1 ? 'sent_now' : 'send_started'))
      onClose()
    } catch (e) { toast.error(groupsError(e, t('err_send_failed'))) } finally { setSaving(false) }
  }
  const valid = picked.length > 0 && (text.trim() || att) && remaining > 0

  return (
    <Modal open={open} onClose={onClose} size="lg" icon={PaperAirplaneIcon} title={t('send_title')} description={t('send_desc')}
      footer={<>
        <Button variant="secondary" onClick={onClose}>{t('cancel')}</Button>
        <Button icon={PaperAirplaneIcon} loading={saving} disabled={!valid || uploading} onClick={submit} className="rtl:[&_svg]:-scale-x-100">{t('start_send', { n: fmtNumber(picked.length) })}</Button>
      </>}>
      <div className="flex flex-col gap-4">
        <Field label={t('pick_groups')} hint={t('pick_hint', { max: MAX_GROUPS_PER_SEND })}>
          <div className="rounded-xl border border-line">
            <div className="flex flex-wrap items-center gap-2 border-b border-line-soft p-2">
              <SearchInput size="sm" value={q} onChange={setQ} placeholder={t('search_groups')} aria-label={t('search_groups')} wrapperClassName="min-w-[160px] flex-1" />
              <span className="text-xs text-muted">{t('selected_n', { n: fmtNumber(picked.length) })}</span>
              <Button size="xs" variant="ghost" onClick={selectShown}>{t('select_all')}</Button>
              {picked.length > 0 && <Button size="xs" variant="ghost" onClick={() => setPicked([])}>{t('clear')}</Button>}
            </div>
            <ul className="max-h-56 divide-y divide-line-soft overflow-y-auto">
              {shown.length === 0 ? <li className="px-3 py-4 text-center text-sm text-muted">{t('no_match')}</li> : shown.map(g => (
                <li key={g.id} className="px-3 py-2">
                  <Checkbox checked={picked.includes(g.id)} onChange={() => toggle(g.id)}
                    label={<span className="flex items-center gap-2"><span dir="auto">{groupName(g)}</span><span className="text-xs text-muted">{t('members_n', { n: fmtNumber(g.size) })}</span></span>} />
                </li>
              ))}
            </ul>
          </div>
        </Field>
        <Field label={t('message')}>
          <Textarea rows={5} value={text} maxLength={MAX_TEXT} onChange={e => setText(e.target.value)} placeholder={t('message_ph')} dir="auto" />
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <input ref={fileRef} type="file" className="hidden" accept={acceptTypes()} onChange={e => pick(e.target.files?.[0])} />
          {att ? (
            <span className="inline-flex max-w-full items-center gap-2 rounded-full border border-line bg-surface-2 py-1 pe-1 ps-3 text-sm text-body">
              <PaperClipIcon className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="truncate" dir="auto">{att.filename}</span>
              <Button size="icon-sm" variant="ghost" icon={XMarkIcon} aria-label={t('attach_remove')} onClick={() => setAtt(null)} />
            </span>
          ) : (
            <Button size="sm" variant="secondary" icon={PaperClipIcon} loading={uploading} onClick={() => fileRef.current?.click()}>{uploading ? t('uploading') : t('attach')}</Button>
          )}
          {!att && <span className="text-xs text-muted">{tm('limits')}</span>}
        </div>
        <p className={cn('rounded-xl px-3.5 py-2.5 text-[13px]', picked.length > remaining ? 'bg-warning-bg text-warning' : 'bg-surface-2 text-muted')}>
          {picked.length > remaining ? t('cap_over', { left: fmtNumber(remaining) }) : t('cap_note', { left: fmtNumber(remaining), cap: fmtNumber(cap) })}
        </p>
      </div>
    </Modal>
  )
}
