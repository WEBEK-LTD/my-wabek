import React, { useEffect, useState } from 'react'
import { useRouter } from 'next/router'
import { useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  BoltIcon, PlusIcon, EllipsisHorizontalIcon, PencilIcon, TrashIcon, ClipboardDocumentListIcon, PauseIcon, PlayIcon,
  TrophyIcon, ClockIcon, DocumentTextIcon, ExclamationTriangleIcon, SparklesIcon, LockClosedIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Badge, Button, Card, ConfirmDialog, Dropdown, EmptyState, PageHeader, Skeleton, Switch, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { Notice } from '@/components/settings/Shared'
import { useT } from '@/lib/i18n-local'
import dict from '@/locales/dashboard/crm-automation/rules'
import { autoErrorText, autoRetry, PlanLocked, STATUS_TONE, useAutoCanEdit, useAutomationMeta, useAutoT, type AutomationMeta } from '@/components/crm-automation/shared'
import { RuleEditor, emptyRule, type RuleDraft } from '@/components/crm-automation/RuleEditor'
import { RuleLog } from '@/components/crm-automation/RuleLog'
import type { RuleAction } from '@/lib/crm-automation/logic'

type K = keyof typeof dict.en
interface RuleRow extends RuleDraft {
  id: string; run_count: number; last_run_at: string | null; failures_7d: number
  last_run: { status: 'success' | 'partial' | 'failed' | 'skipped'; created_at: string } | null
}

function recipes(t: (k: K) => string, meta: AutomationMeta): Array<{ key: K; desc: K; icon: React.ElementType; draft: RuleDraft }> {
  return [
    { key: 'recipe_won', desc: 'recipe_won_desc', icon: TrophyIcon, draft: { ...emptyRule(), name: t('recipe_won'), trigger: 'deal_won', actions: [{ type: 'send_whatsapp', text: '' }, { type: 'add_tag', tag: 'customer' }] } },
    { key: 'recipe_idle', desc: 'recipe_idle_desc', icon: ClockIcon, draft: { ...emptyRule(), name: t('recipe_idle'), trigger: 'deal_idle', trigger_config: { days: 7 }, actions: [{ type: 'create_task', title: '{deal_title}', priority: 'high', due_in_hours: 24, assignee: 'deal_owner' }] } },
    { key: 'recipe_quote', desc: 'recipe_quote_desc', icon: DocumentTextIcon, draft: { ...emptyRule(), name: t('recipe_quote'), trigger: 'customer_no_reply', trigger_config: { days: 3, scope: 'quote' }, actions: [{ type: 'create_task', title: '{name}', priority: 'normal', due_in_hours: 24, assignee: 'deal_owner' }] } },
    { key: 'recipe_overdue', desc: 'recipe_overdue_desc', icon: ExclamationTriangleIcon, draft: { ...emptyRule(), name: t('recipe_overdue'), trigger: 'task_overdue', actions: [{ type: 'notify', message: '', channels: ['in_app', 'push'], assignee: 'account_owner' }] } },
    { key: 'recipe_new', desc: 'recipe_new_desc', icon: SparklesIcon, draft: { ...emptyRule(), name: t('recipe_new'), trigger: 'deal_created', actions: [{ type: 'change_owner', mode: 'round_robin' }, ...(meta.instances.length ? [{ type: 'send_whatsapp', text: '' } as RuleAction] : [])] } },
  ]
}

function RuleCard({ rule, meta, canEdit, onEdit, onLog, onDelete }: { rule: RuleRow; meta: AutomationMeta; canEdit: boolean; onEdit: () => void; onLog: () => void; onDelete: () => void }) {
  const { t, fmtRelative, fmtNumber } = useT(dict)
  const { t: tc } = useAutoT()
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const cfg = rule.trigger_config || {}
  const pipeline = meta.pipelines.find(p => p.id === cfg.pipeline_id)
  const stage = meta.pipelines.flatMap(p => p.stages).find(s => s.id === cfg.stage_id)
  const bits = [
    stage ? t('sum_stage', { stage: stage.name }) : '',
    pipeline ? t('sum_in_pipeline', { pipeline: pipeline.name }) : '',
    cfg.days && (rule.trigger === 'deal_idle' || rule.trigger === 'customer_no_reply') ? t('sum_days', { n: cfg.days }) : '',
    cfg.tag ? t('sum_tag', { tag: cfg.tag }) : '',
    cfg.lifecycle ? t(`lc_${cfg.lifecycle}` as K) : '',
  ].filter(Boolean)
  const toggle = async (v: boolean) => {
    setBusy(true)
    try { await axios.patch(`/api/crm/automation/rules/${rule.id}`, { is_active: v }); toast.success(v ? t('resumed_toast') : t('paused_toast')); qc.invalidateQueries(['crm-automation', 'rules']) }
    catch (e) { toast.error(autoErrorText(e, tc)) } finally { setBusy(false) }
  }
  return (
    <Card padding="none" as="li" className={cn('flex flex-col gap-3 p-4 sm:p-5', !rule.is_active && 'opacity-80')}>
      <div className="flex items-start gap-3">
        <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', rule.is_active ? 'bg-chip text-chip-ink' : 'bg-surface-3 text-muted')}><BoltIcon className="h-5 w-5" aria-hidden="true" /></span>
        <div className="min-w-0 flex-1">
          <button type="button" onClick={canEdit ? onEdit : onLog} className="block max-w-full truncate text-start text-[15px] font-semibold text-ink hover:text-link" dir="auto">{rule.name}</button>
          <p className="mt-0.5 text-[13px] text-body">
            <span className="font-medium">{t(`trigger_${rule.trigger}` as K)}</span>
            {bits.length > 0 && <span className="text-muted"> · {bits.join(' · ')}</span>}
          </p>
        </div>
        <Switch size="sm" checked={rule.is_active} disabled={!canEdit || busy} onChange={toggle} label={<span className="sr-only">{rule.is_active ? t('pause') : t('resume')}</span>} />
        <Dropdown align="end" label={rule.name} trigger={<span className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-surface-3 hover:text-ink"><EllipsisHorizontalIcon className="h-5 w-5" aria-hidden="true" /></span>}
          items={[
            ...(canEdit ? [{ label: tc('edit'), icon: PencilIcon, onClick: onEdit }] : []),
            { label: t('view_log'), icon: ClipboardDocumentListIcon, onClick: onLog },
            ...(canEdit ? [{ label: rule.is_active ? t('pause') : t('resume'), icon: rule.is_active ? PauseIcon : PlayIcon, onClick: () => toggle(!rule.is_active) },
              { label: t('delete_rule'), icon: TrashIcon, danger: true, divider: true, onClick: onDelete }] : []),
          ]} />
      </div>
      <ul className="flex flex-wrap gap-1.5" aria-label={t('then')}>
        {rule.actions.slice(0, 4).map((a, i) => <li key={i}><Badge size="sm" tone="neutral">{t(`action_${a.type}` as K)}</Badge></li>)}
        {rule.actions.length > 4 && <li><Badge size="sm" tone="neutral">{t('and_more', { n: rule.actions.length - 4 })}</Badge></li>}
      </ul>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line-soft pt-3 text-xs text-muted">
        {rule.last_run ? (
          <button type="button" onClick={onLog} className="inline-flex items-center gap-1.5 hover:text-ink">
            <Badge size="sm" dot tone={STATUS_TONE[rule.last_run.status]}>{tc(`run_${rule.last_run.status}` as 'run_success')}</Badge>
            {t('last_run', { when: fmtRelative(rule.last_run.created_at) })}
          </button>
        ) : rule.last_run_at ? (
          // The last runs are looked up for a week; an older one is known from the rule itself.
          <button type="button" onClick={onLog} className="hover:text-ink">{t('last_run', { when: fmtRelative(rule.last_run_at) })}</button>
        ) : <span>{t('never_ran')}</span>}
        {rule.run_count > 0 && <span className="tabular">{t('runs_n', { n: fmtNumber(rule.run_count) })}</span>}
        {rule.failures_7d > 0 && <button type="button" onClick={onLog} className="font-medium text-danger hover:underline">{t('failures_n', { n: fmtNumber(rule.failures_7d) })}</button>}
      </div>
    </Card>
  )
}

export default function AutomationsPage() {
  const { t, fmtNumber } = useT(dict)
  const { t: tc } = useAutoT()
  const router = useRouter()
  const qc = useQueryClient()
  const meta = useAutomationMeta()
  const canEdit = useAutoCanEdit(meta.data)
  const q = useQuery<{ rules: RuleRow[]; limit: number }>(['crm-automation', 'rules'], () => axios.get('/api/crm/automation/rules').then(r => r.data), { retry: autoRetry })
  const [editing, setEditing] = useState<RuleDraft | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [log, setLog] = useState<{ id: string; name: string } | null>(null)
  const [deleting, setDeleting] = useState<RuleRow | null>(null)
  const [busy, setBusy] = useState(false)

  // ?rule=<id> (from a notification) opens the rule's log.
  useEffect(() => {
    const id = router.query.rule
    if (typeof id !== 'string' || !q.data) return
    const r = q.data.rules.find(x => x.id === id)
    if (r) setLog({ id: r.id, name: r.name })
    router.replace('/dashboard/crm/automations', undefined, { shallow: true })
  }, [router.query.rule, q.data]) // eslint-disable-line react-hooks/exhaustive-deps

  const rules = q.data?.rules || []
  const plan = meta.data?.plan
  const limit = q.data?.limit ?? plan?.max_automation_rules ?? 0
  const atLimit = limit >= 0 && rules.length >= limit
  const open = (d: RuleDraft | null) => { setEditing(d); setEditorOpen(true) }
  const remove = async () => {
    if (!deleting) return
    setBusy(true)
    try { await axios.delete(`/api/crm/automation/rules/${deleting.id}`); toast.success(t('deleted')); qc.invalidateQueries(['crm-automation']); setDeleting(null) }
    catch (e) { toast.error(autoErrorText(e, tc)) } finally { setBusy(false) }
  }
  const locked = !!plan && !plan.allow_deal_automation

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('desc')}
          actions={canEdit && !locked ? <Button icon={PlusIcon} disabled={atLimit || !meta.data} onClick={() => open(null)}>{t('new_rule')}</Button> : undefined} />

        {!canEdit && <Notice tone="info" icon={LockClosedIcon}>{tc('view_only')}</Notice>}
        {meta.data && !locked && rules.length > 0 && (
          <p className="text-sm text-muted tabular">{limit < 0 ? t('usage_unlimited', { n: fmtNumber(rules.length) }) : t('usage', { n: fmtNumber(rules.length), max: fmtNumber(limit) })}
            {atLimit && canEdit && <> · <a href="/dashboard/billing" className="font-medium text-link hover:text-link-hover">{tc('upgrade')}</a></>}</p>
        )}

        {q.isLoading || meta.isLoading ? (
          <ul className="grid gap-4 lg:grid-cols-2" aria-busy="true" aria-label={tc('loading')}>
            {[0, 1, 2, 3].map(i => <li key={i}><Card className="space-y-3"><Skeleton className="h-5 w-2/3" /><Skeleton className="h-4 w-1/2" /><Skeleton className="h-6 w-1/3" /></Card></li>)}
          </ul>
        ) : q.isError || meta.isError ? (
          <Card><LoadError title={t('load_failed')} description={autoErrorText(q.error || meta.error, tc)} onRetry={() => { q.refetch(); meta.refetch() }} /></Card>
        ) : locked && !rules.length ? (
          <PlanLocked plan="starter" />
        ) : (
          <>
            {locked && <Notice tone="warning" icon={LockClosedIcon} action={<Button size="sm" variant="secondary" href="/dashboard/billing">{tc('upgrade')}</Button>}>{tc('locked_desc')}</Notice>}
            {rules.length > 0 && (
              <ul className="grid gap-4 lg:grid-cols-2">
                {rules.map(r => (
                  <RuleCard key={r.id} rule={r} meta={meta.data!} canEdit={canEdit && !locked} onEdit={() => open(r)} onLog={() => setLog({ id: r.id, name: r.name })} onDelete={() => setDeleting(r)} />
                ))}
              </ul>
            )}
            {!rules.length && <EmptyState variant="card" icon={BoltIcon} title={t('empty_title')} description={t('empty_desc')} action={canEdit ? <Button icon={PlusIcon} onClick={() => open(null)}>{t('new_rule')}</Button> : undefined} />}
            {canEdit && !locked && !atLimit && meta.data && (
              <section aria-labelledby="recipes" className="space-y-3">
                <h2 id="recipes" className="text-sm font-semibold text-ink">{t('recipes_title')}</h2>
                <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                  {recipes(t, meta.data).map(rc => (
                    <li key={rc.key}>
                      <button type="button" onClick={() => open(rc.draft)}
                        className="flex h-full w-full items-start gap-3 rounded-card border border-line bg-surface p-4 text-start shadow-card transition hover:border-brand-teal hover:shadow-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-teal">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-chip text-chip-ink"><rc.icon className="h-5 w-5" aria-hidden="true" /></span>
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold text-ink">{t(rc.key)}</span>
                          <span className="mt-0.5 block text-xs text-muted">{t(rc.desc)}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>

      {meta.data && <RuleEditor open={editorOpen} draft={editing} meta={meta.data} onClose={() => setEditorOpen(false)} />}
      <RuleLog rule={log} onClose={() => setLog(null)} />
      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} onConfirm={remove} loading={busy} destructive
        title={t('delete_confirm_title')} description={deleting ? t('delete_confirm_desc', { name: deleting.name }) : ''} confirmLabel={tc('delete')} cancelLabel={tc('cancel')} />
    </DashboardLayout>
  )
}
