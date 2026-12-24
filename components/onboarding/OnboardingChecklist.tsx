// Dashboard home: setup-guide progress (#47). Steps open the guide at that step;
// "Hide" dismisses it (the guide stays in the Home menu). Also reminds the owner
// to remove sample data once it is no longer needed.
import Link from 'next/link'
import toast from 'react-hot-toast'
import { useState } from 'react'
import { CheckIcon, ArrowRightIcon } from '@heroicons/react/20/solid'
import { BeakerIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { ProgressBar, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/onboarding/setup'
import type { OnboardingOverview } from '@/lib/onboarding/steps'
import { useOnboarding } from './useOnboarding'

type Key = keyof typeof messages.en

export function OnboardingChecklist({ data, brand, canManage }: { data: OnboardingOverview; brand: string; canManage: boolean }) {
  const { t } = useT(messages)
  const ob = useOnboarding(false)
  const [busy, setBusy] = useState(false)
  const allDone = data.progress.done >= data.progress.total
  const hasSample = data.sample.contacts > 0 || data.sample.deals > 0
  const showChecklist = !data.state.dismissed_at && !data.state.completed_at && !allDone

  const dismiss = () => { setBusy(true); ob.patch({ dismissed: true }).catch(() => toast.error(t('save_error'))).finally(() => setBusy(false)) }
  const removeSample = () => { setBusy(true); ob.sample('remove').then(() => toast.success(t('sample_removed')), () => toast.error(t('sample_error'))).finally(() => setBusy(false)) }

  return (
    <>
      {showChecklist && (
        <section aria-label={t('w_title', { done: data.progress.done, total: data.progress.total })}
          className="relative flex flex-wrap items-center gap-5 overflow-hidden rounded-panel bg-brand-gradient-soft px-5 py-5 text-[#04282C] shadow-[0_18px_44px_rgba(18,181,190,0.22)] sm:px-6">
          <span aria-hidden="true" className="pointer-events-none absolute -end-16 -top-20 h-56 w-56 rounded-full bg-white/20 blur-2xl" />
          {canManage && (
            <button type="button" onClick={dismiss} disabled={busy} aria-label={t('w_dismiss_aria')} title={t('w_dismiss')}
              className="absolute end-3 top-3 rounded-full p-1.5 text-[#04282C]/60 transition hover:bg-[#04282C]/10 hover:text-[#04282C]">
              <XMarkIcon className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
          <div className="relative flex min-w-[220px] flex-[1_1_240px] flex-col gap-2">
            <h2 className="text-lg font-bold">{t('w_title', { done: data.progress.done, total: data.progress.total })}</h2>
            <p className="text-[13px] text-[#04282C]/75">{t('w_sub', { brand })}</p>
            <ProgressBar tone="on-gradient" value={data.progress.done} max={data.progress.total} size="md" className="max-w-[260px]" aria-label={t('w_open')} />
            <Link href="/dashboard/setup" className="mt-1 inline-flex w-fit items-center gap-1 text-[13px] font-semibold text-inherit underline-offset-2 hover:text-inherit hover:underline">
              {t('w_open')}<ArrowRightIcon className="h-4 w-4 rtl:-scale-x-100" aria-hidden="true" />
            </Link>
          </div>
          <ol className="relative flex flex-[3_1_480px] flex-wrap gap-2">
            {data.checklist.map(s => (
              <li key={s.id}>
                {s.done || s.skipped ? (
                  <span className={cn('flex items-center gap-2 rounded-btn bg-[#04282C]/[0.12] px-3.5 py-2.5 text-[13px] font-medium', s.skipped && 'opacity-70')}>
                    {s.done && <CheckIcon className="h-4 w-4" aria-hidden="true" />}
                    <span>{t(`step_${s.id}` as Key)}</span>
                    <span className="sr-only">({s.done ? t('step_done_sr') : t('skipped_badge')})</span>
                    {s.skipped && <span className="text-[11.5px]">· {t('skipped_badge')}</span>}
                  </span>
                ) : (
                  <Link href={`/dashboard/setup?step=${s.id}`}
                    className="flex items-center gap-2 rounded-btn bg-[#04282C] px-3.5 py-2.5 text-[13px] font-semibold text-[#EAF7F5] transition hover:bg-[#0A3A3F] hover:text-white focus-visible:outline-[#04282C]">
                    {t(`step_${s.id}` as Key)}
                  </Link>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
      {hasSample && (
        <div className="flex flex-wrap items-center gap-3 rounded-panel border border-dashed border-amber-400/60 bg-amber-50/70 px-4 py-3 text-[13px] dark:border-amber-400/30 dark:bg-amber-400/[0.06]">
          <BeakerIcon className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-300" aria-hidden="true" />
          <span className="min-w-0 flex-1 text-body">{t('sample_has', { contacts: data.sample.contacts, deals: data.sample.deals })}</span>
          {canManage && <button type="button" onClick={removeSample} disabled={busy} className="font-semibold text-amber-700 hover:underline disabled:opacity-60 dark:text-amber-300">{t('w_sample_remove')}</button>}
        </div>
      )}
    </>
  )
}
