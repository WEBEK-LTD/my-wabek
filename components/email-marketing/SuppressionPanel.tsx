// Suppression list: unsubscribes, hard bounces, spam complaints and manual entries.
import { useEffect, useState } from 'react'
import { useInfiniteQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { NoSymbolIcon, PlusIcon, TrashIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Card, ConfirmDialog, DataTable, EmptyState, Field, Input, Modal, SearchInput, Select, Textarea, type Tone } from '@/components/ui'
import { SectionHeader } from '@/components/growth/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/email-marketing'
import { EmailLoadState, errText } from './shared'

type Key = keyof typeof messages.en
interface Row { id: string; email: string; reason: 'unsubscribed' | 'bounced' | 'complained' | 'manual'; note: string | null; created_at: string }
const TONE: Record<Row['reason'], Tone> = { unsubscribed: 'warning', bounced: 'danger', complained: 'danger', manual: 'neutral' }

export function SuppressionPanel({ canEdit }: { canEdit: boolean }) {
  const { t, fmtRelative, fmtNumber } = useT(messages)
  const has = (k: string) => k in messages.en
  const qc = useQueryClient()
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  const [reason, setReason] = useState('')
  const [addOpen, setAddOpen] = useState(false)
  const [removing, setRemoving] = useState<Row | null>(null)
  useEffect(() => { const id = setTimeout(() => setQ(search.trim()), 300); return () => clearTimeout(id) }, [search])

  const list = useInfiniteQuery(['email-mkt-suppressions', q, reason],
    ({ pageParam = 1 }) => axios.get('/api/email-marketing/suppressions', { params: { q: q || undefined, reason: reason || undefined, page: pageParam } }).then(r => r.data as { suppressions: Row[]; total: number; page: number; has_more: boolean }),
    { getNextPageParam: last => (last.has_more ? last.page + 1 : undefined), keepPreviousData: true })
  const rows = (list.data?.pages || []).flatMap(p => p.suppressions)
  const total = list.data?.pages[0]?.total ?? 0

  const remove = async () => {
    if (!removing) return
    try {
      await axios.delete('/api/email-marketing/suppressions', { params: { email: removing.email } })
      toast.success(t('removed'))
      void qc.invalidateQueries('email-mkt-suppressions'); void qc.invalidateQueries('email-mkt-campaigns')
    } catch (e) { toast.error(errText<Key>(e, t, has)) }
    setRemoving(null)
  }

  if (list.error) return <EmailLoadState error={list.error} onRetry={() => list.refetch()} notMigrated={t('err_not_migrated')} />
  const filtered = !!(q || reason)

  return (
    <Card padding="none">
      <SectionHeader title={t('sup_title')} subtitle={t('sup_sub')} icon={NoSymbolIcon} tone="warning"
        action={canEdit ? <Button size="sm" icon={PlusIcon} onClick={() => setAddOpen(true)}>{t('sup_add')}</Button> : undefined} />
      <div className="flex flex-col gap-3 border-b border-line-soft px-5 py-3 sm:flex-row sm:items-center sm:px-6">
        <SearchInput value={search} onChange={setSearch} placeholder={t('sup_search')} className="sm:max-w-xs" aria-label={t('sup_search')} />
        <Select value={reason} onChange={e => setReason(e.target.value)} aria-label={t('col_reason')} className="sm:w-48"
          options={[{ value: '', label: t('sup_reason_all') }, ...(['unsubscribed', 'bounced', 'complained', 'manual'] as const).map(r => ({ value: r, label: t(`reason_${r}` as Key) }))]} />
        {total > 0 && <span className="text-xs text-muted sm:ms-auto">{fmtNumber(total)}</span>}
      </div>
      <DataTable<Row> rows={rows} loading={list.isLoading} rowKey={r => r.id} caption={t('sup_title')} minWidth={560}
        empty={filtered ? <p className="px-5 py-8 text-center text-sm text-muted">{t('sup_none_found')}</p>
          : <EmptyState icon={NoSymbolIcon} title={t('sup_empty_title')} description={t('sup_empty_desc')} />}
        columns={[
          { key: 'e', header: t('col_email'), cell: r => <div className="min-w-0"><p className="truncate font-medium text-ink" dir="ltr">{r.email}</p>{r.note && <p className="truncate text-xs text-muted" dir="auto">{r.note}</p>}</div> },
          { key: 'r', header: t('col_reason'), cell: r => <Badge tone={TONE[r.reason]} dot>{t(`reason_${r.reason}` as Key)}</Badge> },
          { key: 'd', header: t('col_added'), hideBelow: 'md', cell: r => <span className="text-[13px] text-muted">{fmtRelative(r.created_at)}</span> },
          { key: 'a', header: <span className="sr-only">{t('actions')}</span>, align: 'end', cell: r => canEdit ? <Button size="icon-sm" variant="ghost" icon={TrashIcon} aria-label={`${t('remove')} ${r.email}`} onClick={() => setRemoving(r)} /> : null },
        ]} />
      {list.hasNextPage && <div className="flex justify-center border-t border-line-soft p-3"><Button size="sm" variant="secondary" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>{t('load_more')}</Button></div>}
      <AddModal open={addOpen} onClose={() => setAddOpen(false)} />
      <ConfirmDialog open={!!removing} onClose={() => setRemoving(null)} onConfirm={remove} destructive
        title={t('remove_title', { email: removing?.email || '' })} description={t('remove_desc')} confirmLabel={t('remove')} />
    </Card>
  )
}

function AddModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, fmtNumber } = useT(messages)
  const has = (k: string) => k in messages.en
  const qc = useQueryClient()
  const [text, setText] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setText(''); setNote('') } }, [open])
  const submit = async () => {
    setBusy(true)
    try {
      const r = await axios.post('/api/email-marketing/suppressions', { emails: text, note })
      toast.success(r.data.invalid ? t('sup_added_invalid', { n: fmtNumber(r.data.added), bad: fmtNumber(r.data.invalid) }) : t('sup_added', { n: fmtNumber(r.data.added) }))
      void qc.invalidateQueries('email-mkt-suppressions'); void qc.invalidateQueries('email-mkt-campaigns')
      onClose()
    } catch (e) { toast.error(errText<Key>(e, t, has)) } finally { setBusy(false) }
  }
  return (
    <Modal open={open} onClose={onClose} title={t('sup_add_title')} description={t('sup_add_desc')} icon={NoSymbolIcon} sheetOnMobile
      footer={<><Button variant="secondary" onClick={onClose}>{t('cancel')}</Button><Button loading={busy} disabled={!text.trim()} onClick={submit}>{t('sup_add_btn')}</Button></>}>
      <div className="flex flex-col gap-4">
        <Field label={t('col_email')}><Textarea dir="ltr" rows={6} value={text} onChange={e => setText(e.target.value)} placeholder={'ali@example.com\nsara@example.com'} /></Field>
        <Field label={t('sup_add_note')}><Input dir="auto" value={note} maxLength={200} onChange={e => setNote(e.target.value)} /></Field>
      </div>
    </Modal>
  )
}
