// Industry template preview + apply / uninstall (#46). The list is the server's
// dry-run plan (lib/onboarding/pack-plan.ts), so what you see is what apply does.
import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  ArrowPathIcon, ArrowTopRightOnSquareIcon, CheckCircleIcon, ExclamationTriangleIcon, LockClosedIcon, TrashIcon,
} from '@heroicons/react/24/outline'
import { Badge, Button, ConfirmDialog, EmptyState, Modal, Skeleton, Tabs, cn, type Tone } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/onboarding/templates'
import { PACKS } from '@/lib/onboarding/packs'
import type { PackLang, PackItemKind, PackId } from '@/lib/onboarding/packs/types'
import type { PlannedItem, PlanSummary } from '@/lib/onboarding/pack-plan'
import { PackIcon } from './PackIcon'

type Key = keyof typeof messages.en
interface PreviewResponse {
  pack: { id: string; name: string; description: string; accent: string; icon: string }
  items: PlannedItem[]
  summary: PlanSummary
  install: { status: string; language: string } | null
}
interface ApplyResponse { items: (PlannedItem & { result: string })[]; summary: Record<string, number> }

const KIND_ORDER: PackItemKind[] = ['pipeline', 'field', 'lifecycle', 'tag', 'quick_reply', 'message_template', 'automation', 'automation_preset', 'appointment_service', 'kb_article']
const ACTION_TONE: Record<PlannedItem['action'], Tone> = { create: 'brand', installed: 'success', adopt: 'neutral', store: 'info', skip: 'warning' }
const LANGS: PackLang[] = ['en', 'ar', 'fr', 'tr']

export function PackPreview({ packId, open, onClose, canManage, defaultLang }: {
  packId: PackId | null; open: boolean; onClose: () => void; canManage: boolean; defaultLang: PackLang
}) {
  const { t, fmtNumber, isRTL } = useT(messages)
  const qc = useQueryClient()
  const [lang, setLang] = useState<PackLang>(defaultLang)
  const [busy, setBusy] = useState<'apply' | 'uninstall' | null>(null)
  const [confirmUn, setConfirmUn] = useState(false)
  const [applied, setApplied] = useState<ApplyResponse | null>(null)
  useEffect(() => { if (open) { setApplied(null); setLang(defaultLang) } }, [open, packId, defaultLang])

  const q = useQuery<PreviewResponse>(['onboarding-pack-preview', packId, lang],
    () => axios.get(`/api/onboarding/templates/${packId}`, { params: { lang } }).then(r => r.data),
    { enabled: open && !!packId, retry: false, keepPreviousData: true })
  // Install language is fixed once installed (re-apply uses it).
  useEffect(() => { const l = q.data?.install?.status === 'installed' ? q.data.install.language : null; if (l && l !== lang && LANGS.includes(l as PackLang)) setLang(l as PackLang) }, [q.data, lang])

  const pack = packId ? PACKS[packId] : null
  const installed = q.data?.install?.status === 'installed'
  const groups = useMemo(() => {
    const items = q.data?.items || []
    return KIND_ORDER.map(k => ({ kind: k, items: items.filter(i => i.kind === k) })).filter(g => g.items.length)
  }, [q.data])
  const s = q.data?.summary
  const nothingNew = !!s && s.create + s.store === 0 && s.skip === 0

  const refresh = () => {
    qc.invalidateQueries('onboarding-templates')
    qc.invalidateQueries('onboarding-pack-preview')
    qc.invalidateQueries('onboarding')
    qc.invalidateQueries('crm-lifecycle-labels')
  }

  const apply = async () => {
    setBusy('apply')
    try {
      const r = await axios.post<ApplyResponse>(`/api/onboarding/templates/${packId}`, { lang })
      setApplied(r.data)
      const sm = r.data.summary
      toast.success(t('applied_toast', { created: fmtNumber(sm.created || 0), kept: fmtNumber((sm.installed || 0) + (sm.adopted || 0)) }))
      if (sm.failed) toast.error(t('applied_partial', { failed: fmtNumber(sm.failed) }))
      refresh()
    } catch { toast.error(t('apply_error')) } finally { setBusy(null) }
  }
  const uninstall = async () => {
    setBusy('uninstall')
    try {
      const r = await axios.delete<{ removed: unknown[]; kept: unknown[] }>(`/api/onboarding/templates/${packId}`)
      toast.success(t('un_done', { removed: fmtNumber(r.data.removed.length), kept: fmtNumber(r.data.kept.length) }))
      setConfirmUn(false); setApplied(null); refresh()
    } catch { toast.error(t('un_error')) } finally { setBusy(null) }
  }

  const tplHref = (key: string) => {
    const m = pack?.messageTemplates.find(x => x.key === key)
    if (!m) return '/dashboard/template-assistant'
    const p = new URLSearchParams({ name: m.name, category: m.category, language: lang, body: m.body[lang] })
    return `/dashboard/template-assistant?${p.toString()}`
  }

  const detailFor = (i: PlannedItem) => {
    if (i.kind === 'lifecycle') return i.action === 'adopt' ? t('lifecycle_kept', { label: i.detail || '' }) : t('lifecycle_from', { label: i.label })
    if (i.kind === 'appointment_service') return t('minutes', { n: fmtNumber(Number(i.detail) || 0) })
    if (i.kind === 'field' && i.detail && ['text', 'number', 'date', 'currency'].includes(i.detail)) return t(`ft_${i.detail}` as Key)
    if (i.kind === 'pipeline' && isRTL) return i.detail?.replace(/→/g, '←')
    return i.detail
  }

  const after = applied ? [
    applied.items.some(i => i.kind === 'pipeline' && i.result === 'created') && { href: '/dashboard/crm/deals', label: t('after_pipeline') },
    applied.items.some(i => i.kind === 'quick_reply' && i.result === 'created') && { href: '/dashboard/quick-replies', label: t('after_replies') },
    applied.items.some(i => i.kind === 'automation' && i.result === 'created') && { href: '/dashboard/automation', label: t('after_automation') },
    applied.items.some(i => i.kind === 'appointment_service' && i.result === 'created') && { href: '/dashboard/appointments?tab=services', label: t('after_services') },
    applied.items.some(i => i.kind === 'kb_article' && i.result === 'created') && { href: '/dashboard/knowledge-base', label: t('after_kb') },
  ].filter(Boolean) as { href: string; label: string }[] : []

  return (
    <>
      <Modal open={open} onClose={onClose} size="xl"
        title={pack ? t('preview_title', { name: pack.name[lang] }) : ''}
        description={pack?.description[lang]}
        footer={
          <div className="flex w-full flex-wrap items-center gap-2">
            {installed && canManage && <Button variant="danger-soft" icon={TrashIcon} onClick={() => setConfirmUn(true)} disabled={!!busy}>{t('uninstall')}</Button>}
            <span className="flex-1" />
            <Button variant="secondary" onClick={onClose}>{t('close')}</Button>
            {canManage && (
              <Button icon={installed ? ArrowPathIcon : CheckCircleIcon} onClick={apply} loading={busy === 'apply'} disabled={!q.data || !!busy || (nothingNew && installed)}>
                {busy === 'apply' ? t('applying') : installed ? t('reapply') : t('apply')}
              </Button>
            )}
          </div>
        }>
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3">
            {pack && <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl" style={{ background: `${pack.accent}1F`, color: pack.accent }}><PackIcon name={pack.icon} className="h-6 w-6" /></span>}
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-xs font-medium text-muted">{t('language')}</span>
              <Tabs size="sm" variant="segmented" value={lang} onChange={id => !installed && setLang(id as PackLang)}
                tabs={LANGS.map(l => ({ id: l, label: t(`lang_${l}` as Key), disabled: installed && l !== lang }))} />
            </div>
          </div>
          {!canManage && <p className="rounded-xl border border-line-soft bg-surface-2 px-3.5 py-2.5 text-[13px] text-body">{t('read_only')}</p>}

          {q.isLoading && !q.data ? (
            <div className="flex flex-col gap-3">{[0, 1, 2, 3].map(i => <Skeleton key={i} className="h-16 w-full rounded-xl" />)}</div>
          ) : q.isError && !q.data ? (
            <EmptyState size="sm" icon={ExclamationTriangleIcon} title={t('preview_error')} action={<Button variant="secondary" icon={ArrowPathIcon} onClick={() => q.refetch()}>{t('retry')}</Button>} />
          ) : q.data && (
            <>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                {(['create', 'installed', 'adopt', 'store', 'skip'] as const).map(a => (
                  <div key={a} className={cn('rounded-xl border px-3 py-2.5', (s?.[a] || 0) > 0 ? 'border-line bg-surface' : 'border-line-soft bg-surface-2 opacity-70')}>
                    <div className="tabular text-lg font-bold text-ink">{fmtNumber(s?.[a] || 0)}</div>
                    <div className="text-[11.5px] leading-tight text-muted">{t(`s_${a}` as Key)}</div>
                  </div>
                ))}
              </div>
              {nothingNew && <p className="flex items-center gap-2 rounded-xl bg-success-bg px-3.5 py-2.5 text-[13px] text-success"><CheckCircleIcon className="h-4 w-4 shrink-0" aria-hidden="true" />{t('nothing_new')}</p>}

              {applied && after.length > 0 && (
                <div className="rounded-xl border border-brand-teal/30 bg-chip/50 px-4 py-3">
                  <h3 className="mb-2 text-[13px] font-semibold text-ink">{t('after_title')}</h3>
                  <div className="flex flex-wrap gap-2">{after.map(a => <Button key={a.href} size="sm" variant="secondary" href={a.href} iconEnd={ArrowTopRightOnSquareIcon}>{a.label}</Button>)}</div>
                </div>
              )}

              <div className="flex flex-col gap-4">
                {groups.map(g => (
                  <section key={g.kind} className="flex flex-col gap-2">
                    <h3 className="eyebrow">{t(`k_${g.kind}` as Key)}</h3>
                    {g.kind === 'message_template' && <p className="text-[12.5px] text-muted">{t('tpl_hint')}</p>}
                    <ul className={g.kind === 'tag' ? 'flex flex-wrap gap-2' : 'grid gap-2 sm:grid-cols-2'}>
                      {g.items.map(i => g.kind === 'tag' ? (
                        <li key={i.key}><span className="inline-flex items-center rounded-full border border-line bg-surface-2 px-2.5 py-1 text-[12.5px] text-body" dir="auto">#{i.label}</span></li>
                      ) : (
                        <li key={i.key} className="flex min-w-0 items-start gap-3 rounded-xl border border-line-soft bg-surface px-3.5 py-3">
                          <div className="flex min-w-0 flex-1 flex-col gap-1">
                            <span className="truncate text-[13.5px] font-semibold text-ink" dir="auto">{i.label}</span>
                            {detailFor(i) && <span className="line-clamp-2 text-[12px] text-muted" dir="auto">{detailFor(i)}</span>}
                            {i.action === 'skip' && (
                              <span className="flex items-center gap-1 text-[12px] text-warning"><LockClosedIcon className="h-3.5 w-3.5" aria-hidden="true" />{t(`r_${i.reason || 'not_available'}` as Key)}</span>
                            )}
                            {g.kind === 'message_template' && (
                              <Link href={tplHref(i.key)} className="mt-0.5 inline-flex w-fit items-center gap-1 text-[12.5px] font-medium text-link hover:text-link-hover">
                                {t('open_assistant')}<ArrowTopRightOnSquareIcon className="h-3.5 w-3.5 rtl:-scale-x-100" aria-hidden="true" />
                              </Link>
                            )}
                          </div>
                          <Badge size="sm" tone={ACTION_TONE[i.action]}>{t(`a_${i.action}` as Key)}</Badge>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            </>
          )}
        </div>
      </Modal>
      <ConfirmDialog open={confirmUn} onClose={() => setConfirmUn(false)} onConfirm={uninstall} destructive loading={busy === 'uninstall'}
        title={t('un_title')} description={t('un_desc')} confirmLabel={t('un_confirm')} cancelLabel={t('close')} />
    </>
  )
}
