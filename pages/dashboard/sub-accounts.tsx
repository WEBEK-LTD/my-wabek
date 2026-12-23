// @ts-nocheck
import { useState } from 'react'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { useQuery, useMutation, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  PlusIcon, UserGroupIcon, NoSymbolIcon, CheckCircleIcon, SignalIcon, UsersIcon, ChatBubbleLeftRightIcon,
  ShieldCheckIcon, BookOpenIcon, MegaphoneIcon, AdjustmentsHorizontalIcon,
} from '@heroicons/react/24/outline'
import {
  Avatar, Badge, Button, Card, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, StatCard,
} from '@/components/ui'
import { CardsSkeleton, ErrorState, Notice, PlanGate, apiError } from '@/components/settings/Shared'
import { fmtLimit } from '@/components/settings/format'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/sub-accounts'

// Limit fields: form value (string) ↔ API field, cap key (owner's plan) and default.
const LIMIT_FIELDS = [
  { field: 'max_instances', cap: 'instances', def: 1, label: 'fNumbers' },
  { field: 'max_contacts', cap: 'contacts', def: -1, label: 'fContacts' },
  { field: 'max_messages_month', cap: 'messages', def: 1000, label: 'fMessages' },
  { field: 'max_campaigns', cap: 'campaigns', def: -1, label: 'fCampaigns' },
]

const capOf = (caps, key) => (caps && typeof caps[key] === 'number' ? caps[key] : -1)
const clamp = (value, cap) => (cap < 0 ? value : value < 0 ? cap : Math.min(value, cap))

function limitValues(source, caps) {
  const out = {}
  for (const f of LIMIT_FIELDS) {
    const v = source && typeof source[f.field] === 'number' ? source[f.field] : clamp(f.def, capOf(caps, f.cap))
    out[f.field] = String(v)
  }
  return out
}

/** Field errors (message keys + params) for the limit inputs; {} when valid. */
function limitErrors(values, caps, t) {
  const errs = {}
  for (const f of LIMIT_FIELDS) {
    const s = String(values[f.field] ?? '').trim()
    if (!/^-?\d{1,9}$/.test(s) || parseInt(s, 10) < -1) { errs[f.field] = t('limitInvalid'); continue }
    const n = parseInt(s, 10)
    const cap = capOf(caps, f.cap)
    if (cap >= 0 && (n < 0 || n > cap)) errs[f.field] = t('limitAboveCap', { max: fmtLimit(cap) })
  }
  return errs
}

const toPayload = values => Object.fromEntries(LIMIT_FIELDS.map(f => [f.field, parseInt(String(values[f.field]).trim(), 10)]))

function LimitFields({ values, onChange, caps, errors, t }) {
  return (
    <fieldset className="rounded-card border border-line-soft bg-surface-2/60 p-4">
      <legend className="px-1 text-sm font-medium text-ink">{t('limits')}</legend>
      <div className="grid gap-4 sm:grid-cols-2">
        {LIMIT_FIELDS.map(f => {
          const cap = capOf(caps, f.cap)
          return (
            <Field key={f.field} label={t(f.label)} error={errors[f.field]}
              hint={cap >= 0 ? t('capHint', { max: fmtLimit(cap) }) : t('fContactsHint')}>
              <Input type="number" inputMode="numeric" min={cap >= 0 ? 0 : -1} max={cap >= 0 ? cap : undefined} step={1}
                value={values[f.field]} onChange={e => onChange(f.field, e.target.value)} dir="ltr" />
            </Field>
          )
        })}
      </div>
    </fieldset>
  )
}

export default function SubAccountsPage() {
  return <PlanGate feature="allow_sub_accounts"><SubAccountsContent /></PlanGate>
}

function SubAccountsContent() {
  const { t, lang, fmtDate } = useT(messages)
  const qc = useQueryClient()
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ name: '', email: '', limits: limitValues(null, null) })
  const [formTouched, setFormTouched] = useState(false)
  const [toSuspend, setToSuspend] = useState(null)
  const [editing, setEditing] = useState(null) // { account, limits }
  const [editTouched, setEditTouched] = useState(false)

  const { data, isLoading, isError, error, refetch } = useQuery('sub-accounts', () => axios.get('/api/sub-accounts').then(r => r.data))
  const accounts = data?.accounts || []
  const caps = data?.caps || null
  const activeCount = accounts.filter(a => a.user?.is_active).length
  const seatLimit = typeof data?.limit === 'number' && data.limit > 0 ? data.limit : null
  const seatsFull = data && data.can_create === false

  const openCreate = () => {
    setForm({ name: '', email: '', limits: limitValues(null, caps) })
    setFormTouched(false)
    setShowForm(true)
  }
  const openEdit = acc => {
    setEditing({ account: acc, limits: limitValues(acc, null) })
    setEditTouched(false)
  }

  const suspendMut = useMutation(
    id => axios.delete(`/api/sub-accounts/${id}`),
    { onSuccess: () => { qc.invalidateQueries('sub-accounts'); setToSuspend(null); toast.success(t('suspended')) },
      onError: e => toast.error(apiError(e, t('suspendError'))) }
  )
  const activateMut = useMutation(
    id => axios.put(`/api/sub-accounts/${id}`, { is_active: true }),
    { onSuccess: () => { qc.invalidateQueries('sub-accounts'); toast.success(t('activated')) },
      onError: e => toast.error(apiError(e, t('activateError'))) }
  )

  const createMut = useMutation(
    (body) => axios.post('/api/sub-accounts', body).then(r => r.data),
    {
      onSuccess: (d, body) => {
        qc.invalidateQueries('sub-accounts')
        setShowForm(false)
        if (d?.invite_sent === false) toast(t('createdNoInvite'), { icon: '⚠️' })
        else toast.success(t('createdInvite', { email: body.email }))
      },
      onError: (e) => toast.error(apiError(e, t('createError'))),
    }
  )

  const editMut = useMutation(
    ({ id, body }) => axios.put(`/api/sub-accounts/${id}`, body),
    {
      onSuccess: () => { qc.invalidateQueries('sub-accounts'); setEditing(null); toast.success(t('limitsSaved')) },
      onError: (e) => toast.error(apiError(e, t('limitsSaveError'))),
    }
  )

  const createErrors = limitErrors(form.limits, caps, t)
  const createValid = !!form.name.trim() && !!form.email.trim() && Object.keys(createErrors).length === 0
  const editErrors = editing ? limitErrors(editing.limits, caps, t) : {}
  const editValid = Object.keys(editErrors).length === 0

  const submitCreate = () => {
    setFormTouched(true)
    if (!createValid) return
    createMut.mutate({ name: form.name.trim(), email: form.email.trim(), ...toPayload(form.limits) })
  }
  const submitEdit = () => {
    setEditTouched(true)
    if (!editing || !editValid) return
    editMut.mutate({ id: editing.account.id, body: toPayload(editing.limits) })
  }

  return (
    <DashboardLayout title={t('pageTitle')}>
      <div className="space-y-6">
        <PageHeader
          eyebrow={t('eyebrow')}
          title={t('title')}
          description={t('description')}
          actions={
            <>
              <Button variant="secondary" icon={BookOpenIcon} href="/docs/guides/sub-accounts">{t('guide')}</Button>
              <Button icon={PlusIcon} onClick={openCreate} disabled={isLoading || isError}>{t('newAccount')}</Button>
            </>
          }
        />

        {seatsFull && seatLimit ? (
          <Notice tone="warning" action={<Button size="xs" variant="secondary" href="/dashboard/billing">{t('upgrade')}</Button>}>{t('seatsFull', { limit: seatLimit })}</Notice>
        ) : seatLimit ? (
          <p className="text-sm text-muted">{t('seatsUsed', { used: activeCount, limit: seatLimit })}</p>
        ) : null}

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-3.5">
          <StatCard label={t('statAll')} value={String(accounts.length)} icon={UserGroupIcon} loading={isLoading} />
          <StatCard label={t('statActive')} value={String(activeCount)} icon={CheckCircleIcon} loading={isLoading} />
          <StatCard label={t('statSuspended')} value={String(accounts.length - activeCount)} icon={NoSymbolIcon} loading={isLoading}
            subTone={accounts.length - activeCount > 0 ? 'warning' : 'muted'} />
        </div>

        {isLoading ? (
          <CardsSkeleton count={3} className="h-48" />
        ) : isError ? (
          <ErrorState message={apiError(error, t('loadError'))} onRetry={() => refetch()} />
        ) : accounts.length === 0 ? (
          <EmptyState
            variant="card"
            icon={UserGroupIcon}
            title={t('emptyTitle')}
            description={t('emptyDesc')}
            action={<Button icon={PlusIcon} onClick={openCreate}>{t('createFirst')}</Button>}
          />
        ) : (
          <div className="grid gap-4 [grid-template-columns:repeat(auto-fill,minmax(min(100%,320px),1fr))]">
            {accounts.map(acc => {
              const active = !!acc.user?.is_active
              return (
                <Card key={acc.id} padding="none" interactive className={active ? '' : 'opacity-80'}>
                  <div className="flex items-start gap-3 p-5">
                    <Avatar name={acc.user?.name || acc.user?.email || '?'} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate font-semibold text-ink" dir="auto">{acc.user?.name || '—'}</p>
                        <Badge tone={active ? 'success' : 'danger'} size="sm" dot>{active ? t('active') : t('inactive')}</Badge>
                        {active && acc.user?.is_verified === false && <Badge tone="warning" size="sm">{t('pendingVerify')}</Badge>}
                      </div>
                      <p className="truncate text-sm text-muted"><span dir="ltr">{acc.user?.email}</span></p>
                      <p className="mt-0.5 text-xs text-muted">{t('createdOn', { date: fmtDate(acc.user?.created_at) })}</p>
                    </div>
                  </div>
                  <dl className="grid grid-cols-2 divide-x divide-line-soft border-y border-line-soft bg-surface-2/50 text-center sm:grid-cols-4 rtl:divide-x-reverse">
                    {[
                      { icon: SignalIcon, label: t('limNumbers'), value: fmtLimit(acc.max_instances, lang) },
                      { icon: UsersIcon, label: t('limContacts'), value: fmtLimit(acc.max_contacts, lang) },
                      { icon: ChatBubbleLeftRightIcon, label: t('limMessages'), value: fmtLimit(acc.max_messages_month, lang) },
                      { icon: MegaphoneIcon, label: t('limCampaigns'), value: fmtLimit(acc.max_campaigns ?? -1, lang) },
                    ].map(s => (
                      <div key={s.label} className="px-2 py-3">
                        <dt className="flex items-center justify-center gap-1 text-[11px] text-muted"><s.icon className="h-3.5 w-3.5" aria-hidden="true" />{s.label}</dt>
                        <dd className="mt-0.5 text-sm font-semibold text-ink tabular">{s.value}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="flex flex-wrap justify-end gap-2 px-5 py-3">
                    <Button size="sm" variant="secondary" icon={AdjustmentsHorizontalIcon} onClick={() => openEdit(acc)}>{t('editLimits')}</Button>
                    {active ? (
                      <Button size="sm" variant="danger-soft" icon={NoSymbolIcon} onClick={() => setToSuspend(acc)}>{t('suspend')}</Button>
                    ) : (
                      <Button size="sm" variant="secondary" icon={CheckCircleIcon} loading={activateMut.isLoading && activateMut.variables === acc.id} onClick={() => activateMut.mutate(acc.id)}>{t('activate')}</Button>
                    )}
                  </div>
                </Card>
              )
            })}
          </div>
        )}

        <Card variant="muted">
          <div className="flex items-start gap-3">
            <ShieldCheckIcon className="mt-0.5 h-5 w-5 shrink-0 text-brand-ink" aria-hidden="true" />
            <ul className="grid flex-1 gap-x-8 gap-y-1.5 text-sm text-body sm:grid-cols-2">
              <li>{t('info1')}</li>
              <li>{t('info2')}</li>
              <li>{t('info3')}</li>
              <li>{t('info4')}</li>
            </ul>
          </div>
        </Card>
      </div>

      <Modal
        open={showForm}
        onClose={() => setShowForm(false)}
        size="lg"
        icon={UserGroupIcon}
        title={t('formTitle')}
        description={t('formDesc')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setShowForm(false)}>{t('cancel')}</Button>
            <Button type="submit" form="sub-form" loading={createMut.isLoading} disabled={!form.name.trim() || !form.email.trim()}>{t('createAccount')}</Button>
          </>
        }
      >
        <form id="sub-form" className="space-y-5" noValidate onSubmit={e => { e.preventDefault(); submitCreate() }}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('fullName')} required>
              <Input value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} placeholder={t('namePlaceholder')} />
            </Field>
            <Field label={t('email')} required hint={t('emailHint')}>
              <Input type="email" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} placeholder="client@example.com" dir="ltr" />
            </Field>
          </div>
          <LimitFields t={t} caps={caps} errors={formTouched ? createErrors : {}}
            values={form.limits} onChange={(k, v) => setForm(f => ({ ...f, limits: { ...f.limits, [k]: v } }))} />
        </form>
      </Modal>

      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        size="lg"
        icon={AdjustmentsHorizontalIcon}
        title={t('editTitle')}
        description={editing ? t('editDesc', { name: editing.account.user?.name || editing.account.user?.email || t('theClient') }) : ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)}>{t('cancel')}</Button>
            <Button type="submit" form="sub-edit-form" loading={editMut.isLoading}>{t('saveLimits')}</Button>
          </>
        }
      >
        {editing && (
          <form id="sub-edit-form" className="space-y-5" noValidate onSubmit={e => { e.preventDefault(); submitEdit() }}>
            <LimitFields t={t} caps={caps} errors={editTouched ? editErrors : {}}
              values={editing.limits} onChange={(k, v) => setEditing(ed => ({ ...ed, limits: { ...ed.limits, [k]: v } }))} />
          </form>
        )}
      </Modal>

      <ConfirmDialog cancelLabel={t('cancel')}
        destructive
        open={!!toSuspend}
        onClose={() => setToSuspend(null)}
        onConfirm={() => { if (toSuspend) suspendMut.mutate(toSuspend.id) }}
        loading={suspendMut.isLoading}
        title={t('suspendTitle')}
        description={t('suspendDesc', { name: toSuspend?.user?.name || t('theClient') })}
        confirmLabel={t('suspendConfirm')}
      />
    </DashboardLayout>
  )
}
