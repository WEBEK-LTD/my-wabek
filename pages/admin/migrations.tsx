import { useEffect, useRef, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useQuery } from 'react-query'
import { ArrowsRightLeftIcon, Cog6ToothIcon, GlobeAltIcon } from '@heroicons/react/24/outline'
import { CheckCircleIcon as CheckSolid } from '@heroicons/react/24/solid'
import AdminLayout from '@/components/layout/AdminLayout'
import { Badge, Button, Card, CardHeader, Checkbox, EmptyState, Field, Input, Modal, PageHeader, ProgressBar, SearchInput, Select, Skeleton, Switch, Table, TBody, TD, TH, THead, TR, Tabs, Textarea, cn } from '@/components/ui'
import type { Tone } from '@/components/ui'
import { useAdminT } from '@/components/admin/i18n'
import { ErrorState } from '@/components/admin/shared'
import { apiError } from '@/components/settings/Shared'
import messages from '@/locales/dashboard/whitelabel-migrate/admin-migrations'
import formMessages from '@/locales/dashboard/whitelabel-migrate/migration-form'
import importerMessages from '@/locales/dashboard/whitelabel-migrate/importers'
import { STATUSES, TRANSITIONS, type ChecklistItem, type MigrationStatus, type ServiceSettings, PRICED_SIZES } from '@/lib/migration/service'

type Key = keyof typeof messages.en
type FKey = keyof typeof formMessages.en
const TONE: Record<string, Tone> = { requested: 'brand', scheduled: 'info', in_progress: 'violet', review: 'warning', done: 'success', cancelled: 'neutral' }
const CURRENCIES = ['USD', 'EUR', 'GBP', 'SAR', 'AED', 'EGP', 'TRY', 'KWD', 'QAR', 'MAD']

interface Project {
  id: string; user_id: string | null; origin: string; status: string; source_crm: string; source_other: string | null; data_size: string; record_types: string[]
  contact_name: string; contact_email: string; contact_phone: string | null; company: string | null; preferred_date: string | null; preferred_slot: string | null
  timezone: string | null; notes: string | null; billing: string; price: number; currency: string; scheduled_at: string | null
  checklist: ChecklistItem[]; customer_note: string | null; admin_note: string | null; created_at: string
  owner: { email: string | null; name: string | null } | null; progress?: { done: number; total: number }
}
interface Ev { id: string; kind: string; status: string | null; note: string | null; internal: boolean; actor: string; created_at: string }

export default function AdminMigrationsPage() {
  const { t, fmtRelative } = useAdminT(messages)
  const { t: tf } = useAdminT(formMessages)
  const [filter, setFilter] = useState('all')
  const [q, setQ] = useState('')
  const [term, setTerm] = useState('')
  useEffect(() => { const h = setTimeout(() => setTerm(q.trim()), 300); return () => clearTimeout(h) }, [q])
  const [openId, setOpenId] = useState<string | null>(null)
  const { data, isLoading, error, refetch } = useQuery(['admin-migrations', filter, term], () =>
    axios.get('/api/admin/migrations', { params: { ...(filter === 'all' ? {} : { status: filter }), ...(term ? { q: term } : {}) } }).then(r => r.data as { items: Project[]; counts: Record<string, number>; settings: ServiceSettings }), { keepPreviousData: true })
  const total = Object.values(data?.counts || {}).reduce((a, b) => a + b, 0)

  return (
    <AdminLayout title={t('page_title')}>
      <div className="space-y-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('description')} />
        {data?.settings && <SettingsCard initial={data.settings} onSaved={() => refetch()} />}
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <Tabs variant="pills" value={filter} onChange={setFilter}
            tabs={[{ id: 'all', label: t('all'), count: total }, ...STATUSES.map(s => ({ id: s, label: tf(`st_${s}` as FKey), count: data?.counts?.[s] || 0 }))]} />
          <SearchInput className="lg:w-72" value={q} onChange={setQ} placeholder={t('search')} aria-label={t('search')} />
        </div>
        {isLoading ? <Skeleton className="h-80 w-full rounded-card" /> : error ? <ErrorState title={t('load_error')} onRetry={() => refetch()} /> : !data?.items.length ? (
          <EmptyState variant="card" icon={ArrowsRightLeftIcon} title={t('empty')} description={t('empty_desc')} />
        ) : (
          <Card padding="none">
            <Table minWidth={880}>
              <THead><TR><TH>{t('col_contact')}</TH><TH>{t('col_source')}</TH><TH>{t('col_size')}</TH><TH>{t('col_billing')}</TH><TH>{t('col_status')}</TH><TH>{t('col_progress')}</TH><TH>{t('col_created')}</TH></TR></THead>
              <TBody>
                {data.items.map(p => (
                  <TR key={p.id} onClick={() => setOpenId(p.id)} className="cursor-pointer">
                    <TD sub={<span dir="ltr">{p.contact_email}</span>}>
                      <button type="button" className="flex items-center gap-1.5 font-medium text-ink hover:underline" onClick={e => { e.stopPropagation(); setOpenId(p.id) }}>
                        {!p.user_id && <GlobeAltIcon className="h-4 w-4 text-muted" aria-label={t('public_lead')} />}
                        <span dir="auto">{p.company || p.contact_name}</span>
                      </button>
                    </TD>
                    <TD>{p.source_crm === 'other' && p.source_other ? <span dir="auto">{p.source_other}</span> : tf(`src_${p.source_crm}` as FKey)}</TD>
                    <TD className="whitespace-nowrap">{tf(`size_${p.data_size}` as FKey)}</TD>
                    <TD><Badge size="sm" tone={p.billing === 'paid' ? 'warning' : 'success'}>{tf(`billing_${p.billing}` as FKey)}</Badge></TD>
                    <TD><Badge size="sm" tone={TONE[p.status]} dot>{tf(`st_${p.status}` as FKey)}</Badge></TD>
                    <TD className="w-32"><ProgressBar size="sm" value={p.progress?.total ? (p.progress.done / p.progress.total) * 100 : 0} /></TD>
                    <TD className="whitespace-nowrap text-muted">{fmtRelative(p.created_at)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </Card>
        )}
      </div>
      <ProjectModal id={openId} onClose={() => setOpenId(null)} onChanged={() => refetch()} />
    </AdminLayout>
  )
}

function SettingsCard({ initial, onSaved }: { initial: ServiceSettings; onSaved: () => void }) {
  const { t } = useAdminT(messages)
  const [s, setS] = useState(initial)
  const [busy, setBusy] = useState(false)
  // The list loads again with every filter: only settings that really changed replace what is being typed.
  const stored = JSON.stringify(initial)
  useEffect(() => setS(JSON.parse(stored)), [stored])
  const save = async () => {
    setBusy(true)
    try { await axios.put('/api/admin/migrations', s); toast.success(t('settings_saved')); onSaved() } catch (e) { toast.error(apiError(e)) } finally { setBusy(false) }
  }
  return (
    <Card>
      <CardHeader icon={Cog6ToothIcon} title={t('settings')} />
      <div className="mt-4 grid items-end gap-4 md:grid-cols-2">
        <Switch checked={s.enabled} onChange={v => setS({ ...s, enabled: v })} label={t('enabled')} />
        <Switch checked={s.free_for_annual} onChange={v => setS({ ...s, free_for_annual: v })} label={t('free_for_annual')} description={t('free_for_annual_desc')} />
      </div>
      <p className="mt-5 text-sm font-medium text-ink">{t('price')}</p>
      <p className="mt-0.5 text-xs text-muted">{t('price_by_size_hint')}</p>
      <div className="mt-3 grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-[repeat(3,minmax(0,1fr))_140px_auto]">
        {PRICED_SIZES.map(k => (
          <Field key={k} label={t(`price_${k}` as 'price_lt_1k')}>
            <Input type="number" dir="ltr" min={0} step="1" value={s.prices[k]} onChange={e => setS({ ...s, prices: { ...s.prices, [k]: Math.max(0, Number(e.target.value) || 0) } })} />
          </Field>
        ))}
        <Field label={t('currency')}><Select value={s.currency} onChange={e => setS({ ...s, currency: e.target.value })} options={CURRENCIES.map(c => ({ value: c, label: c }))} /></Field>
        <Button onClick={save} loading={busy}>{t('save_settings')}</Button>
      </div>
    </Card>
  )
}

/** A stored time as the date-and-time field shows it: the admin's own time. */
function localInput(iso: string | null | undefined): string {
  const d = iso ? new Date(iso) : null
  return d && !isNaN(d.getTime()) ? new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''
}

function ProjectModal({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged: () => void }) {
  const { t, fmtDate, fmtDateTime } = useAdminT(messages)
  const { t: tf } = useAdminT(formMessages)
  const { t: ti } = useAdminT(importerMessages)
  const { data, isLoading, error, refetch } = useQuery(['admin-migration', id], () => axios.get(`/api/admin/migrations/${id}`).then(r => r.data as { project: Project; events: Ev[]; imports: { id: string; source: string; created_count: number; updated_count: number; notes_count: number; created_at: string; rolled_back_at: string | null }[] }), { enabled: !!id, cacheTime: 0 })
  const p = data?.project
  const [f, setF] = useState({ status: '', scheduled_at: '', customer_note: '', admin_note: '', billing: 'paid', price: 0, link_email: '', note: '', internal: false })
  const [busy, setBusy] = useState(false)
  // Filled when a project is opened: a tick in the checklist reloads it and must not take back what is typed.
  const filledFor = useRef<string | null>(null)
  useEffect(() => {
    if (!id) { filledFor.current = null; return }
    if (!p || filledFor.current === p.id) return
    filledFor.current = p.id
    setF({ status: p.status, scheduled_at: localInput(p.scheduled_at), customer_note: p.customer_note || '', admin_note: p.admin_note || '', billing: p.billing, price: Number(p.price), link_email: '', note: '', internal: false })
  }, [p, id])

  const patch = async (body: Record<string, unknown>) => {
    setBusy(true)
    try { await axios.patch(`/api/admin/migrations/${id}`, body); if ('status' in body) setF(x => ({ ...x, link_email: '', note: '', internal: false })); toast.success(t('saved')); refetch(); onChanged() } catch (e) { toast.error(apiError(e)) } finally { setBusy(false) }
  }
  const save = () => patch({
    status: f.status, ...(f.scheduled_at !== localInput(p?.scheduled_at) ? { scheduled_at: f.scheduled_at ? new Date(f.scheduled_at).toISOString() : null } : {}), customer_note: f.customer_note, admin_note: f.admin_note,
    billing: f.billing, price: f.price, ...(f.link_email.trim() ? { link_email: f.link_email.trim() } : {}), ...(f.note.trim() ? { note: f.note, internal: f.internal } : {}),
  })
  const next = p ? [p.status, ...(TRANSITIONS[p.status as MigrationStatus] || [])] : []
  const row = (label: string, value: React.ReactNode) => <div className="grid grid-cols-[120px_minmax(0,1fr)] gap-3 py-1.5 text-sm"><dt className="text-muted">{label}</dt><dd className="min-w-0 break-words text-ink">{value || t('none')}</dd></div>

  return (
    <Modal open={!!id} onClose={onClose} size="xl" icon={ArrowsRightLeftIcon} title={p ? (p.company || p.contact_name) : t('details')}
      description={p ? (p.owner?.email ? <span dir="ltr">{p.owner.email}</span> : t('public_lead')) : undefined} footer={<Button variant="secondary" onClick={onClose}>{t('close')}</Button>}>
      {isLoading ? <Skeleton className="h-96 w-full rounded-card" /> : error || !p ? <ErrorState title={t('load_error')} onRetry={() => refetch()} /> : (
        <div className="grid gap-6 lg:grid-cols-2 [&>*]:min-w-0">
          <div className="min-w-0 space-y-5">
            <section>
              <h3 className="eyebrow mb-2">{t('request')}</h3>
              <dl className="divide-y divide-line-soft">
                {row(t('col_contact'), <span className="block"><span className="block" dir="auto">{p.contact_name}</span><span className="block text-muted" dir="ltr">{p.contact_email}</span></span>)}
                {row(t('phone'), p.contact_phone && <span dir="ltr">{p.contact_phone}</span>)}
                {row(t('col_source'), p.source_crm === 'other' ? p.source_other : tf(`src_${p.source_crm}` as FKey))}
                {row(t('col_size'), tf(`size_${p.data_size}` as FKey))}
                {row(t('record_types'), p.record_types.map(r => tf(`rt_${r}` as FKey)).join(' · '))}
                {row(t('preferred'), p.preferred_date ? `${fmtDate(p.preferred_date)}${p.preferred_slot ? ` · ${tf(`slot_${p.preferred_slot}` as FKey)}` : ''}` : null)}
                {row(t('timezone'), p.timezone && <span dir="ltr">{p.timezone}</span>)}
                {row(t('notes'), p.notes && <span className="whitespace-pre-line" dir="auto">{p.notes}</span>)}
              </dl>
            </section>
            <section>
              <h3 className="eyebrow mb-2">{t('checklist')}</h3>
              <ul className="space-y-1.5">
                {p.checklist.map(i => (
                  <li key={i.key}>
                    <Checkbox checked={i.done} disabled={busy} onChange={e => patch({ checklist: { key: i.key, done: e.target.checked } })}
                      label={<span className={cn(i.done && 'text-ink')}>{tf(`cl_${i.key}` as FKey)}{i.done_at && <span className="ms-2 text-xs text-muted">{fmtDate(i.done_at)}</span>}</span>} />
                  </li>
                ))}
              </ul>
            </section>
            {data!.imports.length > 0 && (
              <section>
                <h3 className="eyebrow mb-2">{t('imports')}</h3>
                <ul className="space-y-1 text-sm">
                  {data!.imports.map(i => <li key={i.id} className="flex items-center gap-2"><CheckSolid className="h-4 w-4 text-success" aria-hidden="true" />
                    {`s_${i.source}` in importerMessages.en ? ti(`s_${i.source}` as keyof typeof importerMessages.en) : i.source} · {i.created_count} / {i.updated_count}{i.notes_count ? ` / ${i.notes_count}` : ''} · {fmtDate(i.created_at)}</li>)}
                </ul>
              </section>
            )}
            <section>
              <h3 className="eyebrow mb-2">{t('timeline')}</h3>
              <ol className="max-h-72 space-y-2 overflow-y-auto">
                {data!.events.map(e => (
                  <li key={e.id} className={cn('border-s-2 ps-3 text-sm', e.internal ? 'border-violet/50' : 'border-line')}>
                    <p className="text-ink">{e.kind === 'status' && e.status ? t('ev_status', { status: tf(`st_${e.status}` as FKey) })
                      : e.kind === 'checklist' && e.note ? t('ev_checklist', { item: tf(`cl_${e.note.split(':')[0]}` as FKey) })
                        : e.kind === 'import' ? t('ev_import') : t('ev_note')}</p>
                    {e.kind === 'note' && e.note && <p className="whitespace-pre-line text-body" dir="auto">{e.note}</p>}
                    <p className="text-xs text-muted">{t(`by_${e.actor}` as Key)} · {fmtDateTime(e.created_at)}</p>
                  </li>
                ))}
              </ol>
            </section>
          </div>
          <Card>
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t('move_to')}><Select value={f.status} onChange={e => setF({ ...f, status: e.target.value })} options={next.map(s => ({ value: s, label: tf(`st_${s}` as FKey) }))} /></Field>
                <Field label={t('scheduled_at')}><Input type="datetime-local" dir="ltr" value={f.scheduled_at} onChange={e => setF({ ...f, scheduled_at: e.target.value })} /></Field>
                <Field label={t('billing')}><Select value={f.billing} onChange={e => setF({ ...f, billing: e.target.value })} options={['paid', 'quote', 'free_annual', 'free_admin'].map(b => ({ value: b, label: tf(`billing_${b}` as FKey) }))} /></Field>
                <Field label={t('price_field')}><Input type="number" dir="ltr" min={0} disabled={f.billing !== 'paid'} value={f.price} endAdornment={<span className="text-xs text-muted">{p.currency}</span>} onChange={e => setF({ ...f, price: Math.max(0, Number(e.target.value) || 0) })} /></Field>
              </div>
              <Field label={t('customer_note')}><Textarea rows={3} maxLength={2000} value={f.customer_note} onChange={e => setF({ ...f, customer_note: e.target.value })} /></Field>
              <Field label={t('admin_note')}><Textarea rows={3} maxLength={4000} value={f.admin_note} onChange={e => setF({ ...f, admin_note: e.target.value })} /></Field>
              {!p.user_id && <Field label={t('link_email')} hint={t('link_hint')}><Input dir="ltr" type="email" value={f.link_email} onChange={e => setF({ ...f, link_email: e.target.value })} /></Field>}
              <Field label={t('message')}><Textarea rows={2} maxLength={2000} value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></Field>
              <Checkbox checked={f.internal} onChange={e => setF({ ...f, internal: e.target.checked })} label={t('internal')} />
              <Button onClick={save} loading={busy}>{t('save')}</Button>
            </div>
          </Card>
        </div>
      )}
    </Modal>
  )
}
