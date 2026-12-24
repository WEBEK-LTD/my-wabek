import React, { useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import { useQuery, useQueryClient } from 'react-query'
import toast from 'react-hot-toast'
import { BanknotesIcon } from '@heroicons/react/24/outline'
import { Button, Field, Input, Modal, Select, Tabs, Textarea } from '@/components/ui'
import { useAdminT, useApiError } from '../i18n'
import type { AdminPlanRef } from './types'
import messages from '@/locales/admin/user-drawer'

type Cycle = 'monthly' | 'yearly'
const CURRENCIES = ['USD', 'EGP', 'SAR', 'AED', 'EUR']

function addCycle(cycle: Cycle, from = new Date()): string {
  const d = new Date(from)
  if (cycle === 'yearly') d.setFullYear(d.getFullYear() + 1)
  else d.setMonth(d.getMonth() + 1)
  return d.toISOString().slice(0, 10)
}

/** "Activate paid plan" — the support flow after a customer paid outside the stores. */
export function ManualActivationModal({ open, onClose, userId, userName, plans, currentPlanId }: {
  open: boolean; onClose: () => void; userId: string; userName: string; plans: AdminPlanRef[]; currentPlanId?: string | null
}) {
  const { t, fmtDate } = useAdminT(messages)
  const apiError = useApiError()
  const qc = useQueryClient()
  const paid = useMemo(() => plans.filter(p => Number(p.price_monthly || 0) > 0), [plans])
  const [planId, setPlanId] = useState('')
  const [cycle, setCycle] = useState<Cycle>('monthly')
  const [end, setEnd] = useState(addCycle('monthly'))
  const [amount, setAmount] = useState('')
  const [currency, setCurrency] = useState('USD')
  const [method, setMethod] = useState('bank_transfer')
  const [reference, setReference] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setPlanId(paid.some(p => p.id === currentPlanId) ? String(currentPlanId) : paid[0]?.id || '')
    setCycle('monthly'); setEnd(addCycle('monthly')); setAmount(''); setCurrency('USD'); setMethod('bank_transfer'); setReference(''); setNote('')
  }, [open, currentPlanId, paid])

  const history = useQuery<{ payments: { id: string; created_at: string; amount: number | null; currency: string | null; method: string; period_end: string; plans?: { name: string } | null }[] }>(
    ['admin-manual-payments', userId], () => axios.get(`/api/admin/manual-activation?user_id=${userId}`).then(r => r.data), { enabled: open },
  )
  const methodLabel: Record<string, string> = { bank_transfer: t('methodBank'), instapay: t('methodInstapay'), vodafone_cash: t('methodVodafone'), cash: t('methodCash'), other: t('methodOther') }

  const submit = async () => {
    if (!planId) { toast.error(t('choosePaidPlan')); return }
    setBusy(true)
    try {
      const r = await axios.post('/api/admin/manual-activation', {
        user_id: userId, plan_id: planId, billing_cycle: cycle,
        // End of the chosen day, local time.
        period_end: new Date(`${end}T23:59:59`).toISOString(),
        amount: amount === '' ? null : Number(amount), currency: amount === '' ? null : currency,
        method, reference, note,
      })
      toast.success(t('activated', { plan: r.data.plan_name, date: fmtDate(new Date(`${end}T12:00:00`).toISOString()) }))
      qc.invalidateQueries('admin-users')
      qc.invalidateQueries(['admin-user-detail', userId])
      qc.invalidateQueries('admin-subscriptions')
      qc.invalidateQueries('admin-subscriptions-summary')
      onClose()
    } catch (e) {
      toast.error(apiError(e, t('changeWasNotSaved')))
    } finally { setBusy(false) }
  }

  return (
    <Modal open={open} onClose={onClose} size="lg" icon={BanknotesIcon} title={t('activateTitle')} description={t('activateDesc', { name: userName })}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('cancel')}</Button>
        <Button loading={busy} onClick={submit} data-testid="manual-activate-submit">{t('activateConfirm')}</Button>
      </>}>
      <div className="space-y-4" data-testid="manual-activation-form">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('plan')}>
            <Select value={planId} onChange={e => setPlanId(e.target.value)}
              options={paid.map(p => ({ value: p.id, label: `${p.name} — $${p.price_monthly ?? 0}${t('mo')}` }))} />
          </Field>
          <Field label={t('cycle')}>
            <Tabs variant="segmented" size="sm" value={cycle} aria-label={t('cycle')}
              onChange={v => { setCycle(v as Cycle); setEnd(addCycle(v as Cycle)) }}
              tabs={[{ id: 'monthly', label: t('cycleMonthly') }, { id: 'yearly', label: t('cycleYearly') }]} />
          </Field>
          <Field label={t('periodEnd')}>
            <Input type="date" dir="ltr" value={end} min={new Date().toISOString().slice(0, 10)} onChange={e => setEnd(e.target.value)} />
          </Field>
          <Field label={t('method')}>
            <Select value={method} onChange={e => setMethod(e.target.value)}
              options={Object.entries(methodLabel).map(([value, label]) => ({ value, label }))} />
          </Field>
          <Field label={t('amount')} hint={t('amountHint')}>
            <Input type="number" dir="ltr" min={0} step="0.01" value={amount} onChange={e => setAmount(e.target.value)} />
          </Field>
          <Field label={t('currency')}>
            <Select value={currency} onChange={e => setCurrency(e.target.value)} options={CURRENCIES.map(c => ({ value: c, label: c }))} />
          </Field>
        </div>
        <Field label={t('reference')}>
          <Input dir="auto" maxLength={200} value={reference} placeholder={t('referencePlaceholder')} onChange={e => setReference(e.target.value)} />
        </Field>
        <Field label={t('note')}>
          <Textarea rows={2} maxLength={1000} value={note} onChange={e => setNote(e.target.value)} />
        </Field>
        <div>
          <p className="mb-1.5 text-xs font-semibold text-muted">{t('lastPayments')}</p>
          {(history.data?.payments || []).length ? (
            <ul className="divide-y divide-line-soft rounded-xl border border-line text-xs">
              {history.data!.payments.slice(0, 5).map(p => (
                <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2">
                  <span className="text-ink">{fmtDate(p.created_at)}</span>
                  <span className="text-muted">{p.plans?.name || '—'}</span>
                  <span className="text-muted">{methodLabel[p.method] || p.method}</span>
                  {p.amount !== null && <span dir="ltr" className="tabular text-ink">{p.amount} {p.currency}</span>}
                  <span className="ms-auto text-muted">→ {fmtDate(p.period_end)}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-xs text-muted">{t('noManualPayments')}</p>}
        </div>
      </div>
    </Modal>
  )
}
