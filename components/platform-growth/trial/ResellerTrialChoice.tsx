// Reseller settings card: whether customers who sign up with the reseller's
// invite code get the platform's free full-plan trial (#129).
import { useQuery, useQueryClient, useMutation } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { CheckCircleIcon, InformationCircleIcon, NoSymbolIcon, SparklesIcon } from '@heroicons/react/24/outline'
import { Card, Skeleton, cn } from '@/components/ui'
import { IconTile, pgError } from '@/components/platform-growth/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/platform-growth/trial'

interface Resp { mode: 'inherit' | 'on' | 'off'; platform: { enabled: boolean; days: number } }

export function ResellerTrialChoice() {
  const { t, fmtNumber } = useT(messages)
  const qc = useQueryClient()
  const q = useQuery<Resp>('pg-reseller-trial', () => axios.get('/api/platform-growth/trial/reseller').then(r => r.data), { retry: false })
  const save = useMutation((mode: Resp['mode']) => axios.put('/api/platform-growth/trial/reseller', { mode }).then(r => r.data as Resp), {
    onSuccess: d => { qc.setQueryData('pg-reseller-trial', d); toast.success(t('rs_saved')) },
    onError: (e: unknown) => void toast.error(pgError(e, undefined, t('rs_failed'))),
  })
  if (q.error) return null // no reseller profile yet / feature not migrated
  const mode = q.data?.mode === 'off' ? 'off' : 'inherit'
  const options = [
    { value: 'inherit' as const, icon: CheckCircleIcon, label: t('rs_inherit'), desc: t('rs_inherit_desc') },
    { value: 'off' as const, icon: NoSymbolIcon, label: t('rs_off'), desc: t('rs_off_desc') },
  ]
  return (
    <Card>
      <div className="mb-4 flex items-start gap-3">
        <IconTile icon={SparklesIcon} tone="violet" />
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-ink">{t('rs_title')}</h3>
          <p className="mt-0.5 text-sm leading-relaxed text-muted">{t('rs_desc')}</p>
        </div>
      </div>
      {q.isLoading ? <Skeleton className="h-24 w-full rounded-card" /> : (
        <>
          <div role="radiogroup" aria-label={t('rs_title')} className="grid gap-2 sm:grid-cols-2">
            {options.map(o => {
              const selected = mode === o.value
              return (
                <button key={o.value} type="button" role="radio" aria-checked={selected} disabled={save.isLoading}
                  onClick={() => { if (!selected) save.mutate(o.value) }}
                  className={cn('flex items-start gap-3 rounded-card border p-4 text-start transition disabled:opacity-70',
                    selected ? 'border-brand-teal bg-chip/40 shadow-ring' : 'border-line hover:border-line-strong')}>
                  <o.icon className={cn('mt-0.5 h-5 w-5 shrink-0', selected ? 'text-brand-ink' : 'text-muted')} aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-ink">{o.label}</span>
                    <span className="mt-1 block text-xs leading-relaxed text-muted">{o.desc}</span>
                  </span>
                </button>
              )
            })}
          </div>
          <p className={cn('mt-3 flex items-start gap-2 rounded-xl px-3 py-2.5 text-xs leading-relaxed', q.data?.platform.enabled ? 'bg-surface-2 text-body' : 'bg-warning-bg text-warning')}>
            <InformationCircleIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {q.data?.platform.enabled ? t('rs_platform_on', { n: fmtNumber(q.data.platform.days) }) : t('rs_platform_off')}{' '}
              {t('rs_invite_note')}
            </span>
          </p>
        </>
      )}
    </Card>
  )
}

export default ResellerTrialChoice
