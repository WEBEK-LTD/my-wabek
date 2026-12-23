// People who filled in a landing page while the plan had no room for another contact.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { TrashIcon, UserPlusIcon } from '@heroicons/react/24/outline'
import { Button, Card, ConfirmDialog } from '@/components/ui'
import { useJourneyError } from '@/components/journeys/Gate'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/journeys/landing'
import common from '@/locales/dashboard/journeys/common'

interface Lead { id: string; phone: string; name: string | null; answers: Array<{ label: string; value: string }>; created_at: string }

export function WaitingLeads({ pageId, canEdit }: { pageId: string; canEdit: boolean }) {
  const { t, fmtNumber, fmtDateTime } = useT(messages)
  const { t: tc } = useT(common)
  const errText = useJourneyError()
  const qc = useQueryClient()
  const key = ['landing-waiting', pageId]
  const url = `/api/landing-pages/${pageId}/waiting`
  const q = useQuery<{ leads: Lead[]; total: number }>(key, () => axios.get(url).then(r => r.data), { retry: false })
  const [drop, setDrop] = useState<Lead | null>(null)
  const add = useMutation(() => axios.post<{ added: number; left: number; full: boolean }>(url).then(r => r.data), {
    onSuccess: r => {
      qc.invalidateQueries(key); qc.invalidateQueries('contacts')
      if (r.added) toast.success(t('waiting_added', { n: fmtNumber(r.added) }))
      if (r.full) toast.error(t('waiting_full', { n: fmtNumber(r.left) }), { duration: 7000 })
    },
    onError: (e: unknown) => { toast.error(errText(e)) },
  })
  const remove = useMutation((lead: Lead) => axios.delete(url, { params: { lead: lead.id } }), {
    onSuccess: () => { setDrop(null); qc.invalidateQueries(key) },
    onError: (e: unknown) => { setDrop(null); toast.error(errText(e)) },
  })
  const d = q.data
  if (!d?.total) return null
  return (
    <Card>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-ink">{t('waiting_title', { n: fmtNumber(d.total) })}</h2>
          <p className="mt-1 text-sm text-muted">{t('waiting_desc')}</p>
        </div>
        {canEdit && (
          <div className="flex shrink-0 flex-wrap gap-2">
            <Button size="sm" variant="secondary" href="/dashboard/billing">{t('waiting_upgrade')}</Button>
            <Button size="sm" icon={UserPlusIcon} loading={add.isLoading} onClick={() => add.mutate()}>{t('waiting_add')}</Button>
          </div>
        )}
      </div>
      {d.leads.length > 0 && (
        <ul className="mt-4 divide-y divide-line-soft border-t border-line-soft">
          {d.leads.map(l => (
            <li key={l.id} className="flex items-start gap-3 py-3">
              <div className="min-w-0 flex-1 text-sm">
                <p className="truncate font-medium text-ink">{l.name ? <bdi>{l.name}</bdi> : <bdi dir="ltr">+{l.phone}</bdi>}</p>
                <p className="text-xs text-muted">{l.name && <><bdi dir="ltr">+{l.phone}</bdi> · </>}{fmtDateTime(l.created_at)}</p>
                {l.answers.map((a, i) => <p key={i} className="mt-1 break-words text-body"><span className="text-muted"><bdi>{a.label}</bdi>: </span><bdi>{a.value}</bdi></p>)}
              </div>
              {canEdit && <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={`${tc('delete')} ${l.name || l.phone}`} onClick={() => setDrop(l)} />}
            </li>
          ))}
        </ul>
      )}
      {d.leads.length > 0 && d.total > d.leads.length && <p className="text-xs text-muted">{t('waiting_newest', { n: fmtNumber(d.leads.length) })}</p>}
      <ConfirmDialog destructive open={!!drop} onClose={() => setDrop(null)} onConfirm={() => { if (drop) remove.mutate(drop) }} loading={remove.isLoading}
        title={t('waiting_delete_title', { name: drop?.name || (drop ? `+${drop.phone}` : '') })} description={t('waiting_delete_desc')} confirmLabel={tc('delete')} cancelLabel={tc('cancel')} />
    </Card>
  )
}
