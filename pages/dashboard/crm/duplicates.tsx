import React, { useState } from 'react'
import { useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { ArrowsRightLeftIcon, CheckBadgeIcon, CheckCircleIcon, EnvelopeIcon, PhoneIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Avatar, Badge, Button, Card, Checkbox, ConfirmDialog, EmptyState, PageHeader, Skeleton, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { SourceLabel, StageBadge, contactName, crmErrorText, useCrmAccess, useCrmT } from '@/components/crm/shared'
import { useT } from '@/lib/i18n-local'
import dict from '@/locales/dashboard/crm/duplicates'
import { canUseWhatsApp, contactLabel, phoneText } from '@/lib/channels/phone-display'

type Key = keyof typeof dict.en
interface Dup { id: string; phone: string; name: string | null; email: string | null; tags: string[] | null; created_at: string; lifecycle_stage: string; lead_score: number; source: string | null; opted_out: boolean; is_blocked: boolean }
interface Group { reasons: string[]; contacts: Dup[] }

/** The merge API takes this many profiles at a time. */
const MERGE_STEP = 10

function GroupCard({ g, canEdit, onDone }: { g: Group; canEdit: boolean; onDone: () => void }) {
  const { t, fmtDate, fmtNumber } = useT(dict)
  const { t: tc } = useCrmT()
  // The oldest profile with a real number (the list is sorted by age).
  const [keep, setKeep] = useState((g.contacts.find(c => canUseWhatsApp(c.phone)) || g.contacts[0]).id)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [left, setLeft] = useState<Set<string>>(new Set()) // unticked: stay out of the merge
  const [progress, setProgress] = useState(0)
  const others = g.contacts.filter(c => c.id !== keep && !left.has(c.id)).map(c => c.id)
  const choose = (id: string) => { setKeep(id); setLeft(s => { const n = new Set(s); n.delete(id); return n }) }
  const primary = g.contacts.find(c => c.id === keep)!
  const reasons = g.reasons.map(r => t(`reason_${r}` as Key)).join(' · ')

  const merge = async () => {
    setBusy(true)
    let done = 0
    try {
      for (; done < others.length; done += MERGE_STEP) {
        setProgress(done)
        await axios.post('/api/crm/duplicates/merge', { primary_id: keep, merge_ids: others.slice(done, done + MERGE_STEP) })
      }
      toast.success(t('merged'))
      setConfirm(false)
      onDone()
    } catch (e) {
      toast.error(crmErrorText(e, tc))
      if (done) onDone() // the first steps are merged: show what is left
    } finally { setBusy(false); setProgress(0) }
  }
  const dismiss = async () => {
    setBusy(true)
    try {
      await axios.post('/api/crm/duplicates/dismiss', { ids: g.contacts.map(c => c.id) })
      toast.success(t('dismissed'))
      onDone()
    } catch (e) { toast.error(crmErrorText(e, tc)) } finally { setBusy(false) }
  }

  return (
    <Card padding="none" as="section" className="overflow-hidden" aria-label={t('group_label', { reasons })}>
      <div className="flex flex-wrap items-center gap-2 border-b border-line-soft px-5 py-3">
        {g.reasons.map(r => <Badge key={r} tone={r === 'name' ? 'warning' : 'brand'} size="sm" icon={r === 'phone' ? PhoneIcon : r === 'email' ? EnvelopeIcon : undefined}>{t(`reason_${r}` as Key)}</Badge>)}
        <span className="flex-1" />
        {canEdit && <>
          <Button size="sm" variant="ghost" disabled={busy} onClick={dismiss}>{t('dismiss')}</Button>
          <Button size="sm" icon={ArrowsRightLeftIcon} disabled={busy || !others.length} onClick={() => setConfirm(true)}>{t('merge', { n: fmtNumber(others.length + 1) })}</Button>
        </>}
      </div>
      <div role="radiogroup" aria-label={t('keep')} className="grid sm:grid-cols-2 xl:grid-cols-3 [&>*]:border-b [&>*]:border-line-soft sm:[&>*]:border-e">
        {g.contacts.map(c => {
          const on = c.id === keep
          return (
            <div key={c.id} className={cn('relative -mb-px flex flex-col bg-surface transition', on ? 'ring-2 ring-inset ring-brand-teal' : 'hover:bg-surface-2')}>
            <button type="button" role="radio" aria-checked={on} disabled={!canEdit} onClick={() => choose(c.id)}
              className={cn('flex flex-1 flex-col gap-2 p-4 text-start', !canEdit && 'cursor-default', left.has(c.id) && 'opacity-60')}>
              <span className="flex items-center gap-3">
                <Avatar name={contactLabel(c)} size="md" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold text-ink" dir="auto">{c.name || tc('no_name')}</span>
                  {canUseWhatsApp(c.phone)
                    ? <span className="block truncate text-xs text-muted"><bdi dir="ltr">{phoneText(c.phone)}</bdi></span>
                    : <span className="block truncate text-xs text-muted">{t('no_number')}</span>}
                </span>
                {on && <CheckBadgeIcon className="h-5 w-5 shrink-0 text-brand-teal" aria-hidden="true" />}
              </span>
              <span className="truncate text-xs text-muted"><bdi dir="ltr">{c.email || '—'}</bdi></span>
              <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                <StageBadge stage={c.lifecycle_stage} size="sm" />
                <span><SourceLabel source={c.source} /></span>
                <span>· {t('added', { date: fmtDate(c.created_at) })}</span>
              </span>
              {canEdit && <span className={cn('text-xs font-medium', on ? 'text-brand-ink' : 'text-muted')}>{on ? t('keeping') : t('keep')}</span>}
            </button>
            {canEdit && !on && g.contacts.length > 2 && (
              <div className="px-4 pb-4">
                <Checkbox checked={!left.has(c.id)} disabled={busy} label={t('include')} onChange={e => { const n = new Set(left); if (e.target.checked) n.delete(c.id); else n.add(c.id); setLeft(n) }} />
              </div>
            )}
            </div>
          )
        })}
      </div>
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={merge} loading={busy}
        title={t('merge_title')} description={busy && others.length > MERGE_STEP ? t('merging', { n: fmtNumber(progress), total: fmtNumber(others.length) }) : t('merge_desc', { name: contactName(primary) })}
        confirmLabel={t('merge', { n: fmtNumber(others.length + 1) })} cancelLabel={tc('cancel')} />
    </Card>
  )
}

export default function DuplicatesPage() {
  const { t, fmtNumber } = useT(dict)
  const { t: tc } = useCrmT()
  const qc = useQueryClient()
  const access = useCrmAccess()
  const q = useQuery<{ groups: Group[]; scanned: number; truncated: boolean }>('crm-duplicates', () => axios.get('/api/crm/duplicates').then(r => r.data), { retry: false })
  const groups = q.data?.groups || []
  const done = () => { qc.invalidateQueries('crm-duplicates'); qc.invalidateQueries('crm-contacts') }

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <PageHeader back={{ href: '/dashboard/crm/contacts', label: t('back') }} eyebrow={t('eyebrow')} title={t('title')} description={t('desc')} />
        {q.data && <p className="text-sm text-muted">{q.data.truncated ? t('truncated', { n: fmtNumber(q.data.scanned) }) : t('scanned', { n: fmtNumber(q.data.scanned) })}</p>}
        {q.isLoading ? (
          <div className="space-y-4" aria-busy="true" aria-label={tc('loading')}>{[0, 1].map(i => <Skeleton key={i} className="h-48 rounded-panel" />)}</div>
        ) : q.isError ? (
          <Card><LoadError title={t('load_failed')} description={crmErrorText(q.error, tc)} onRetry={() => q.refetch()} /></Card>
        ) : groups.length === 0 ? (
          <EmptyState variant="card" icon={CheckCircleIcon} title={t('empty_title')} description={t('empty_desc')} />
        ) : (
          <div className="space-y-4">
            {groups.map(g => <GroupCard key={g.contacts.map(c => c.id).join('-')} g={g} canEdit={access.canEdit} onDone={done} />)}
          </div>
        )}
      </div>
    </DashboardLayout>
  )
}
