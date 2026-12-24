import React, { useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useMutation, useQueryClient } from 'react-query'
import { ConfirmDialog } from '@/components/ui'
import { apiError } from '@/components/settings/Shared'
import { refreshPlan } from '@/lib/plan-queries'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/billing'

interface Replaces { code: string; current_plan: string; current_until: string | null; plan: string; until: string; done?: () => void }

/**
 * Redeeming a gift code, the same on the billing and the reseller page: a code
 * that would end another plan is only used after a yes that names both.
 */
export function useGiftRedeem() {
  const { t, fmtDate } = useT(messages)
  const qc = useQueryClient()
  const [ask, setAsk] = useState<Replaces | null>(null)
  const mut = useMutation(
    (v: { code: string; confirm?: boolean; done?: () => void }) => axios.post('/api/billing/redeem-gift', { code: v.code, confirm: v.confirm }).then(r => r.data),
    {
      onSuccess: (r, v) => {
        setAsk(null)
        toast.success(t('giftActivated', { plan: r.plan, date: fmtDate(r.expires_at) }))
        void refreshPlan(qc)
        v.done?.()
      },
      onError: (e, v) => {
        const d = (e as { response?: { data?: Record<string, any> } })?.response?.data
        if (d?.code === 'gift_replaces_plan') {
          setAsk({ code: v.code, done: v.done, current_plan: d.current_plan, current_until: d.current_until, plan: d.plan, until: d.until })
          return
        }
        setAsk(null)
        if (d?.code === 'gift_plan_permanent') toast.error(t('giftPermanent', { plan: String(d.plan || '') }), { duration: 8000 })
        else toast.error(apiError(e, t('giftInvalid')))
      },
    },
  )
  const dialog = (
    <ConfirmDialog
      open={!!ask}
      onClose={() => setAsk(null)}
      onConfirm={() => { if (ask) mut.mutate({ code: ask.code, done: ask.done, confirm: true }) }}
      loading={mut.isLoading}
      title={ask ? t('giftReplaceTitle', { current: ask.current_plan, plan: ask.plan }) : ''}
      description={ask ? t(ask.current_until ? 'giftReplaceBody' : 'giftReplaceBodyOpen', {
        current: ask.current_plan, currentUntil: ask.current_until ? fmtDate(ask.current_until) : '', plan: ask.plan, until: fmtDate(ask.until),
      }) : ''}
      confirmLabel={t('giftReplaceConfirm')}
      cancelLabel={t('giftReplaceCancel')}
    />
  )
  return { redeem: (code: string, done?: () => void) => mut.mutate({ code: code.trim(), done }), loading: mut.isLoading, dialog }
}
