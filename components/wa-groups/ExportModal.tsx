// Members of a group → contacts, only after the agent confirms consent.
import { useEffect, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useQuery } from 'react-query'
import { ShieldCheckIcon, UserPlusIcon } from '@heroicons/react/24/outline'
import { Button, Checkbox, Field, Input, Modal, Skeleton } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/groups'
import { groupTag } from '@/lib/wa-groups/core'
import { groupName, groupsError, type Group } from './shared'

interface Members { total: number; hidden: number; members: { phone: string; admin: string | null; contact_id: string | null }[] }

export function ExportModal({ group, onClose, onDone }: { group: Group | null; onClose: () => void; onDone: () => void }) {
  const { t, fmtNumber } = useT(messages)
  const [consent, setConsent] = useState(false)
  const [tagExisting, setTagExisting] = useState(false)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  useEffect(() => { setConsent(false); setTagExisting(false); setNote('') }, [group?.id])
  const { data, isLoading, error, refetch } = useQuery<Members>(['wa-group-members', group?.id], () => axios.get(`/api/wa-groups/${group!.id}/members`).then(r => r.data), { enabled: !!group, retry: false })
  const known = data?.members.filter(m => m.contact_id).length || 0
  const fresh = (data?.members.length || 0) - known
  const count = fresh + (tagExisting ? known : 0)

  const submit = async () => {
    if (!group) return
    setSaving(true)
    try {
      const r = await axios.post(`/api/wa-groups/${group.id}/export`, { consent: true, note: note.trim() || undefined, tag_existing: tagExisting })
      toast.success(t('export_done', { created: fmtNumber(r.data.created), tagged: fmtNumber(r.data.tagged), skipped: fmtNumber(r.data.skipped) }))
      onDone(); onClose()
    } catch (e) { toast.error(groupsError(e)) } finally { setSaving(false) }
  }

  const stat = (label: string, value: number, hint?: string) => (
    <div className="rounded-xl border border-line-soft bg-surface-2 px-3.5 py-3">
      <p className="text-xs text-muted">{label}</p>
      <p className="tabular text-xl font-semibold text-ink">{fmtNumber(value)}</p>
      {hint && <p className="mt-0.5 text-[11.5px] leading-snug text-muted">{hint}</p>}
    </div>
  )

  return (
    <Modal open={!!group} onClose={onClose} size="md" icon={UserPlusIcon} title={t('export_title')}
      description={group ? t('export_desc', { group: groupName(group), tag: groupTag(group.subject) }) : undefined}
      footer={<>
        <Button variant="secondary" onClick={onClose}>{t('cancel')}</Button>
        <Button icon={UserPlusIcon} loading={saving} disabled={!consent || !data || count === 0} onClick={submit}>{t('export_btn', { n: fmtNumber(count) })}</Button>
      </>}>
      {isLoading ? (
        <div className="flex flex-col gap-3" aria-label={t('loading_members')}><p className="text-sm text-muted">{t('loading_members')}</p><Skeleton className="h-20 w-full rounded-xl" /></div>
      ) : error ? (
        <LoadError size="sm" description={groupsError(error)} onRetry={() => refetch()} />
      ) : data ? (
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {stat(t('m_total'), data.total)}
            {stat(t('m_new'), fresh)}
            {stat(t('m_known'), known)}
            {stat(t('m_hidden'), data.hidden)}
          </div>
          {data.hidden > 0 && <p className="text-xs text-muted">{t('m_hidden_hint')}</p>}
          {fresh === 0 && <p className="rounded-xl bg-surface-2 px-3.5 py-2.5 text-[13px] text-muted">{t('nothing_new')}</p>}
          {known > 0 && <Checkbox checked={tagExisting} onChange={e => setTagExisting(e.target.checked)} label={t('tag_existing')} />}
          <Field label={t('consent_note')}>
            <Input value={note} maxLength={300} onChange={e => setNote(e.target.value)} placeholder={t('consent_note_ph')} dir="auto" />
          </Field>
          <div className="rounded-xl border border-brand-teal/30 bg-chip/40 p-3.5">
            <Checkbox checked={consent} onChange={e => setConsent(e.target.checked)}
              label={<span className="inline-flex items-center gap-1.5 font-medium text-ink"><ShieldCheckIcon className="h-4 w-4 text-brand-ink" aria-hidden="true" />{t('consent')}</span>}
              description={t('consent_hint')} />
          </div>
        </div>
      ) : null}
    </Modal>
  )
}
