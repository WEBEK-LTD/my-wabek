// Setup guide (#47): industry → number → contacts → team → template → done.
// Every step links to the existing flow (numbers, importer, team, templates);
// a step counts as done from real account data, or can be skipped.
import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import toast from 'react-hot-toast'
import {
  ArrowLeftIcon, ArrowPathIcon, ArrowRightIcon, ArrowUpTrayIcon, BeakerIcon, CheckIcon, DevicePhoneMobileIcon,
  ExclamationTriangleIcon, RocketLaunchIcon, SparklesIcon, Squares2X2Icon, UserGroupIcon, UserPlusIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { usePermissions } from '@/components/layout/usePermissions'
import { Badge, Button, Card, EmptyState, PageHeader, ProgressBar, Skeleton, cn } from '@/components/ui'
import { useWhiteLabel } from '@/hooks/useWhiteLabel'
import { useOnboarding } from '@/components/onboarding/useOnboarding'
import { PackIcon } from '@/components/onboarding/PackIcon'
import { PackPreview } from '@/components/onboarding/PackPreview'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/onboarding/setup'
import { PACK_LIST, PACKS } from '@/lib/onboarding/packs'
import type { PackId, PackLang } from '@/lib/onboarding/packs/types'
import { WIZARD_STEPS, type WizardStep } from '@/lib/onboarding/steps'

type Key = keyof typeof messages.en
type Step = WizardStep | 'done'
const STEPS: Step[] = [...WIZARD_STEPS, 'done']
const ICONS: Record<Step, React.ElementType> = {
  industry: Squares2X2Icon, number: DevicePhoneMobileIcon, contacts: ArrowUpTrayIcon, team: UserGroupIcon, template: SparklesIcon, done: RocketLaunchIcon,
}

export default function SetupGuidePage() {
  const { t, lang, fmtNumber } = useT(messages)
  const router = useRouter()
  const { brandName } = useWhiteLabel()
  const brand = brandName || 'WABEK'
  const { me, isOwner } = usePermissions()
  const canManage = isOwner || (me as { member_role?: string } | null)?.member_role === 'admin'
  const uiLang: PackLang = lang === 'ar' || lang === 'fr' || lang === 'tr' ? lang : 'en'
  const ob = useOnboarding()
  const data = ob.data
  const [busy, setBusy] = useState<string | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)

  const step: Step = STEPS.includes(router.query.step as Step) ? (router.query.step as Step) : 'industry'
  const go = (s: Step) => router.replace({ query: { ...router.query, step: s } }, undefined, { shallow: true })
  // First visit: start at the first open step.
  const [started, setStarted] = useState(false)
  useEffect(() => {
    if (started || !data || !router.isReady) return
    setStarted(true)
    if (!router.query.step) {
      const first = data.checklist.find(c => !c.done && !c.skipped)
      if (first && first.id !== 'industry') go(first.id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, router.isReady])

  const item = (id: WizardStep) => data?.checklist.find(c => c.id === id)
  const idx = STEPS.indexOf(step)
  const next = () => go(STEPS[Math.min(idx + 1, STEPS.length - 1)])
  const back = () => go(STEPS[Math.max(idx - 1, 0)])

  const save = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key)
    try { await fn(); if (ok) toast.success(ok) } catch { toast.error(t('save_error')) } finally { setBusy(null) }
  }
  const skip = (id: WizardStep) => save(`skip-${id}`, async () => { await ob.patch({ step: { id, status: 'skipped' } }); next() })
  const pickIndustry = (id: PackId | null) => save('industry', async () => {
    await ob.patch(id ? { industry: id } : { industry: null, step: { id: 'industry', status: 'skipped' } })
    next()
  })
  const sampleAction = (a: 'add' | 'remove') => {
    setBusy(`sample-${a}`)
    ob.sample(a, uiLang).then(() => toast.success(a === 'add' ? t('sample_added') : t('sample_removed')), () => toast.error(t('sample_error'))).finally(() => setBusy(null))
  }

  const suggested = data?.state.industry ? PACKS[data.state.industry] : null
  const openCount = data ? data.checklist.filter(c => !c.done && !c.skipped).length : 0

  const Footer = ({ id, nextLabel }: { id?: WizardStep; nextLabel?: string }) => (
    <div className="mt-6 flex flex-wrap items-center gap-2 border-t border-line-soft pt-4">
      {idx > 0 && <Button variant="ghost" icon={ArrowLeftIcon} className="rtl:[&_svg]:-scale-x-100" onClick={back}>{t('back')}</Button>}
      <span className="flex-1" />
      {id && canManage && !item(id)?.done && (item(id)?.skipped
        ? <Button variant="ghost" onClick={() => save(`unskip-${id}`, () => ob.patch({ step: { id, status: null } }))}>{t('undo_skip')}</Button>
        : <Button variant="ghost" loading={busy === `skip-${id}`} onClick={() => skip(id)}>{t('skip')}</Button>)}
      <Button variant="dark" iconEnd={ArrowRightIcon} className="rtl:[&_svg]:-scale-x-100" onClick={next}>{nextLabel || t('next')}</Button>
    </div>
  )

  const StepHead = ({ id, title, desc }: { id: Step; title: string; desc: string }) => {
    const Icon = ICONS[id]
    const it = id !== 'done' ? item(id) : null
    return (
      <div className="mb-5 flex items-start gap-3.5">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-chip text-brand-ink"><Icon className="h-6 w-6" aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold text-ink">{title}</h2>
            {it?.done && <Badge tone="success" size="sm" icon={CheckIcon}>{t('done_badge')}</Badge>}
            {it?.skipped && <Badge tone="neutral" size="sm">{t('skipped_badge')}</Badge>}
          </div>
          <p className="mt-1 text-[13.5px] leading-relaxed text-body">{desc}</p>
        </div>
      </div>
    )
  }

  const panel = useMemo(() => step, [step])

  return (
    <DashboardLayout>
      <div className="flex flex-col gap-5">
        <PageHeader eyebrow={t('eyebrow')} title={t('title', { brand })} description={t('description')} />
        {ob.isLoading ? (
          <div className="grid gap-4 lg:grid-cols-[280px_1fr]"><Skeleton className="h-80 rounded-panel" /><Skeleton className="h-96 rounded-panel" /></div>
        ) : ob.isError || !data ? (
          <EmptyState variant="card" icon={ExclamationTriangleIcon} title={t('load_error')} action={<Button variant="secondary" icon={ArrowPathIcon} onClick={() => ob.refetch()}>{t('retry')}</Button>} />
        ) : (
          <div className="grid items-start gap-4 lg:grid-cols-[280px_1fr]">
            {/* Stepper */}
            <Card padding="none" className="lg:sticky lg:top-24">
              <div className="flex flex-col gap-2 border-b border-line-soft px-4 py-4">
                <span className="text-[13px] font-semibold text-ink">{t('progress', { done: fmtNumber(data.progress.done), total: fmtNumber(data.progress.total) })}</span>
                <ProgressBar value={data.progress.done} max={data.progress.total} size="md" aria-label={t('progress', { done: data.progress.done, total: data.progress.total })} />
              </div>
              <ol className="flex gap-1 overflow-x-auto p-2 lg:flex-col lg:overflow-visible">
                {STEPS.map((s, i) => {
                  const it = s !== 'done' ? item(s) : null
                  const active = s === step
                  return (
                    <li key={s} className="shrink-0 lg:shrink" ref={el => { if (active && el && typeof window !== 'undefined' && window.innerWidth < 1024) el.scrollIntoView({ block: 'nearest', inline: 'center' }) }}>
                      <button type="button" onClick={() => go(s)} aria-current={active ? 'step' : undefined}
                        className={cn('flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-start transition', active ? 'bg-chip text-ink' : 'text-body hover:bg-surface-2')}>
                        <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[12px] font-bold',
                          it?.done ? 'bg-emerald-500 text-white' : active ? 'bg-brand-gradient text-[#04282C]' : 'border border-line bg-surface text-muted')}>
                          {it?.done ? <CheckIcon className="h-4 w-4" aria-hidden="true" /> : fmtNumber(i + 1)}
                        </span>
                        <span className="hidden min-w-0 flex-col lg:flex">
                          <span className="truncate text-[13.5px] font-semibold">{t(`step_${s}` as Key)}</span>
                          <span className="truncate text-[12px] text-muted">{it?.skipped ? t('skipped_badge') : t(`sd_${s}` as Key)}</span>
                        </span>
                        <span className="text-[13px] font-semibold lg:hidden">{active ? t(`step_${s}` as Key) : ''}</span>
                        {it?.done && <span className="sr-only">({t('step_done_sr')})</span>}
                      </button>
                    </li>
                  )
                })}
              </ol>
            </Card>

            <Card padding="lg">
              {!canManage && <p className="mb-4 rounded-xl border border-line-soft bg-surface-2 px-3.5 py-2.5 text-[13px] text-body">{t('read_only')}</p>}

              {panel === 'industry' && (
                <>
                  <StepHead id="industry" title={t('industry_t')} desc={t('industry_d')} />
                  <div role="radiogroup" aria-label={t('industry_t')} className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                    {PACK_LIST.map(p => {
                      const sel = data.state.industry === p.id
                      return (
                        <button key={p.id} type="button" role="radio" aria-checked={sel} disabled={!canManage || !!busy} onClick={() => pickIndustry(p.id)}
                          className={cn('flex items-center gap-3 rounded-2xl border px-3.5 py-3 text-start transition disabled:cursor-not-allowed',
                            sel ? 'border-brand-teal bg-chip/60 ring-2 ring-brand-teal/30' : 'border-line bg-surface hover:border-line-strong hover:bg-surface-2')}>
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={{ background: `${p.accent}1F`, color: p.accent }}><PackIcon name={p.icon} className="h-5 w-5" /></span>
                          <span className="min-w-0 flex-1 text-[14px] font-semibold text-ink">{p.name[uiLang]}</span>
                          {sel && <CheckIcon className="h-5 w-5 shrink-0 text-brand-ink" aria-hidden="true" />}
                        </button>
                      )
                    })}
                    <button type="button" disabled={!canManage || !!busy} onClick={() => pickIndustry(null)}
                      className="flex flex-col items-start gap-0.5 rounded-2xl border border-dashed border-line px-3.5 py-3 text-start hover:border-line-strong hover:bg-surface-2 disabled:cursor-not-allowed">
                      <span className="text-[14px] font-semibold text-ink">{t('industry_other')}</span>
                      <span className="text-[12px] text-muted">{t('industry_other_d')}</span>
                    </button>
                  </div>
                  <Footer />
                </>
              )}

              {panel === 'number' && (
                <>
                  <StepHead id="number" title={t('number_t')} desc={t('number_d')} />
                  {data.numbers.length ? (
                    <ul className="mb-4 flex flex-col gap-2">
                      {data.numbers.map(n => (
                        <li key={n.id} className="flex items-center gap-3 rounded-xl border border-line-soft bg-surface-2 px-3.5 py-2.5">
                          <DevicePhoneMobileIcon className="h-5 w-5 shrink-0 text-muted" aria-hidden="true" />
                          <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-ink" dir="auto">{n.name || n.phone}</span>
                          {n.phone && n.name && <span className="hidden text-[12.5px] text-muted sm:inline" dir="ltr">{n.phone}</span>}
                          <Badge size="sm" tone={n.status === 'connected' ? 'success' : 'warning'} dot>{n.status === 'connected' ? t('number_connected') : t('number_not_connected')}</Badge>
                        </li>
                      ))}
                    </ul>
                  ) : <p className="mb-4 text-[13px] text-muted">{t('number_none')}</p>}
                  <div className="flex flex-wrap gap-2">
                    <Button icon={DevicePhoneMobileIcon} href="/dashboard/instances">{data.numbers.length ? t('number_manage') : t('number_connect')}</Button>
                  </div>
                  <Footer id="number" />
                </>
              )}

              {panel === 'contacts' && (
                <>
                  <StepHead id="contacts" title={t('contacts_t')} desc={t('contacts_d')} />
                  {item('contacts')?.done && <p className="mb-3 text-[13px] text-success">{t('contacts_have')}</p>}
                  <div className="flex flex-wrap gap-2">
                    <Button icon={ArrowUpTrayIcon} href="/dashboard/crm/import">{t('contacts_import')}</Button>
                    <Button variant="secondary" icon={UserPlusIcon} href="/dashboard/contacts">{t('contacts_add')}</Button>
                  </div>
                  <div className="mt-6 rounded-2xl border border-dashed border-amber-400/60 bg-amber-50/60 p-4 dark:border-amber-400/30 dark:bg-amber-400/[0.06]">
                    <div className="flex items-start gap-3">
                      <BeakerIcon className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-300" aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <h3 className="text-[14px] font-semibold text-ink">{t('sample_t')}</h3>
                        <p className="mt-1 text-[13px] leading-relaxed text-body">{t('sample_d')}</p>
                        {(data.sample.contacts > 0 || data.sample.deals > 0) && (
                          <p className="mt-2 text-[12.5px] font-medium text-amber-700 dark:text-amber-300">{t('sample_has', { contacts: fmtNumber(data.sample.contacts), deals: fmtNumber(data.sample.deals) })}</p>
                        )}
                        {canManage && (
                          <div className="mt-3">
                            {data.sample.contacts > 0 || data.sample.deals > 0
                              ? <Button size="sm" variant="danger-soft" loading={busy === 'sample-remove'} onClick={() => sampleAction('remove')}>{t('sample_remove')}</Button>
                              : <Button size="sm" variant="secondary" icon={BeakerIcon} loading={busy === 'sample-add'} disabled={!data.migrated} onClick={() => sampleAction('add')}>{t('sample_add')}</Button>}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                  <Footer id="contacts" />
                </>
              )}

              {panel === 'team' && (
                <>
                  <StepHead id="team" title={t('team_t')} desc={t('team_d')} />
                  {item('team')?.done && <p className="mb-3 text-[13px] text-success">{t('team_have')}</p>}
                  {isOwner && <Button icon={UserGroupIcon} href="/dashboard/team">{t('team_invite')}</Button>}
                  <Footer id="team" />
                </>
              )}

              {panel === 'template' && (
                <>
                  <StepHead id="template" title={t('template_t')} desc={t('template_d')} />
                  {suggested ? (
                    <div className="flex flex-col gap-3 rounded-2xl border border-line bg-surface-2 p-4 sm:flex-row sm:items-center">
                      <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl" style={{ background: `${suggested.accent}1F`, color: suggested.accent }}><PackIcon name={suggested.icon} className="h-6 w-6" /></span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="eyebrow">{t('template_suggested')}</span>
                          {data.installed_packs.includes(suggested.id) && <Badge size="sm" tone="success" icon={CheckIcon}>{t('template_installed')}</Badge>}
                        </div>
                        <h3 className="mt-0.5 text-[15px] font-bold text-ink">{suggested.name[uiLang]}</h3>
                        <p className="mt-1 line-clamp-2 text-[13px] text-body">{suggested.description[uiLang]}</p>
                      </div>
                      <Button icon={SparklesIcon} onClick={() => setPreviewOpen(true)}>{t('template_preview')}</Button>
                    </div>
                  ) : <p className="text-[13px] text-muted">{t('template_pick_industry')}</p>}
                  <div className="mt-3"><Button variant="ghost" href="/dashboard/crm/templates">{t('template_browse')}</Button></div>
                  <Footer id="template" />
                </>
              )}

              {panel === 'done' && (
                <>
                  <StepHead id="done" title={t('done_t')} desc={t('done_d')} />
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {data.checklist.map(c => (
                      <li key={c.id}>
                        <button type="button" onClick={() => go(c.id)} className="flex w-full items-center gap-3 rounded-xl border border-line-soft bg-surface px-3.5 py-3 text-start hover:bg-surface-2">
                          <span className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-full', c.done ? 'bg-emerald-500 text-white' : 'border border-line bg-surface-2 text-muted')}>
                            {c.done ? <CheckIcon className="h-4 w-4" aria-hidden="true" /> : <span className="h-1.5 w-1.5 rounded-full bg-current" />}
                          </span>
                          <span className="min-w-0 flex-1 text-[13.5px] font-medium text-ink">{t(`step_${c.id}` as Key)}</span>
                          {c.skipped && <Badge size="sm" tone="neutral">{t('skipped_badge')}</Badge>}
                        </button>
                      </li>
                    ))}
                  </ul>
                  {openCount > 0 && <p className="mt-3 text-[13px] text-muted">{t('done_incomplete', { n: fmtNumber(openCount) })}</p>}
                  <div className="mt-6 flex flex-wrap justify-end gap-2 border-t border-line-soft pt-4">
                    <Button variant="ghost" icon={ArrowLeftIcon} className="rtl:[&_svg]:-scale-x-100" onClick={back}>{t('back')}</Button>
                    <Button icon={RocketLaunchIcon} loading={busy === 'complete'} onClick={() => canManage
                      ? save('complete', async () => { await ob.patch({ completed: true }); router.push('/dashboard') })
                      : router.push('/dashboard')}>{t('done_cta')}</Button>
                  </div>
                </>
              )}
            </Card>
          </div>
        )}
      </div>
      {suggested && <PackPreview packId={suggested.id} open={previewOpen} onClose={() => { setPreviewOpen(false); ob.refetch() }} canManage={canManage} defaultLang={uiLang} />}
    </DashboardLayout>
  )
}
