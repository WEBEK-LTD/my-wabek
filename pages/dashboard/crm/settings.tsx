import React, { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  AdjustmentsHorizontalIcon, ChartBarIcon, LockClosedIcon, PencilIcon, PlusIcon, SparklesIcon, TrashIcon, VariableIcon, EllipsisHorizontalIcon,
} from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import {
  Badge, Button, Card, CardHeader, ConfirmDialog, Dropdown, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, Switch, Textarea, cn,
} from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { Notice } from '@/components/settings/Shared'
import { crmErrorText, useCrmAccess, useCrmT, usePlanFeatures } from '@/components/crm/shared'
import { DEFAULT_SCORE_RULES, FIELD_TYPES, PER_OCCURRENCE_RULES, SCORE_RULE_KEYS, type ScoreRules } from '@/lib/crm/core'
import { errorBody } from '@/components/campaigns/shared'
import { useT } from '@/lib/i18n-local'
import dict from '@/locales/dashboard/crm/settings'
import scoreDict from '@/locales/dashboard/crm/score'

type Key = keyof typeof dict.en
type SKey = keyof typeof scoreDict.en
interface FieldDef { id: string; key: string; label: string; type: string; options: string[]; currency: string | null }

const slug = (s: string) => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40)

function FieldModal({ open, onClose, field, presetKey }: { open: boolean; onClose: () => void; field: FieldDef | null; presetKey?: string }) {
  const { t } = useT(dict)
  const { t: tc } = useCrmT()
  const qc = useQueryClient()
  const [label, setLabel] = useState('')
  const [key, setKey] = useState('')
  const [keyTouched, setKeyTouched] = useState(false)
  const [type, setType] = useState('text')
  const [options, setOptions] = useState('')
  const [currency, setCurrency] = useState('SAR')
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!open) return
    setLabel(field?.label || presetKey || '')
    setKey(field?.key || presetKey || '')
    setKeyTouched(!!field || !!presetKey)
    setType(field?.type || 'text')
    setOptions((field?.options || []).join('\n'))
    setCurrency(field?.currency || 'SAR')
    setErr(null)
  }, [open, field, presetKey])

  const save = async () => {
    setBusy(true)
    setErr(null)
    const body = { label: label.trim(), key: key.trim(), type, options: options.split('\n').map(s => s.trim()).filter(Boolean), currency: currency.trim().toUpperCase() }
    try {
      if (field) await axios.patch(`/api/crm/fields/${field.id}`, body)
      else await axios.post('/api/crm/fields', body)
      toast.success(t('field_saved'))
      qc.invalidateQueries('crm-fields')
      onClose()
    } catch (e) {
      const code = errorBody(e)?.code
      const map: Record<string, Key> = { invalid_key: 'err_invalid_key', reserved_key: 'err_reserved_key', duplicate_key: 'err_duplicate_key', invalid_options: 'err_invalid_options', invalid_currency: 'err_invalid_currency', invalid_label: 'err_invalid_label' }
      setErr(code && map[code] ? t(map[code]) : crmErrorText(e, tc))
    } finally { setBusy(false) }
  }

  return (
    <Modal open={open} onClose={onClose} title={field ? t('field_edit') : t('field_new')} icon={VariableIcon} size="md"
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button loading={busy} onClick={save}>{tc('save')}</Button></>}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); save() }}>
        <Field label={t('field_label')} required>
          <Input value={label} maxLength={80} placeholder={t('field_label_ph')} autoFocus dir="auto"
            onChange={e => { setLabel(e.target.value); if (!keyTouched) setKey(slug(e.target.value)) }} />
        </Field>
        <Field label={t('field_key')} hint={t('field_key_hint', { key: `{${key || 'key'}}` })}>
          <Input value={key} disabled={!!field} dir="ltr" className="font-mono" maxLength={64}
            onChange={e => { setKey(e.target.value.replace(/[^\w.-]/g, '')); setKeyTouched(true) }} />
        </Field>
        <Field label={t('field_type')}>
          <Select value={type} onChange={e => setType(e.target.value)} options={FIELD_TYPES.map(x => ({ value: x, label: t(`type_${x}` as Key) }))} />
        </Field>
        {type === 'select' && (
          <Field label={t('field_options')} hint={t('field_options_hint')}>
            <Textarea rows={4} value={options} onChange={e => setOptions(e.target.value)} dir="auto" />
          </Field>
        )}
        {type === 'currency' && (
          <Field label={t('field_currency')}>
            <Input value={currency} maxLength={3} dir="ltr" className="w-28 uppercase" onChange={e => setCurrency(e.target.value.replace(/[^a-z]/gi, '').toUpperCase())} />
          </Field>
        )}
        {err && <p role="alert" className="text-sm text-danger">{err}</p>}
      </form>
    </Modal>
  )
}

function ScoringCard({ enabled, canEdit }: { enabled: boolean; canEdit: boolean }) {
  const { t } = useT(dict)
  const { t: ts } = useT(scoreDict)
  const { t: tc } = useCrmT()
  const q = useQuery<{ scoring: ScoreRules }>('crm-settings', () => axios.get('/api/crm/customers/settings').then(r => r.data), { retry: false })
  const [rules, setRules] = useState<ScoreRules>(DEFAULT_SCORE_RULES)
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (q.data?.scoring) setRules(q.data.scoring) }, [q.data])
  const locked = !enabled
  const set = (k: keyof ScoreRules, patch: Partial<ScoreRules[keyof ScoreRules]>) => setRules(r => ({ ...r, [k]: { ...r[k], ...patch } }))
  const save = async () => {
    setBusy(true)
    try { await axios.put('/api/crm/customers/settings', { scoring: rules }); toast.success(t('scoring_saved')) } catch (e) { toast.error(crmErrorText(e, tc)) } finally { setBusy(false) }
  }
  return (
    <Card padding="none" id="scoring">
      <CardHeader className="px-5 pt-5 sm:px-6" title={t('scoring_title')} subtitle={t('scoring_sub')} icon={ChartBarIcon}
        action={locked ? <Badge tone="violet" icon={LockClosedIcon}>Pro</Badge> : undefined} />
      {locked && (
        <div className="mx-5 mt-4 flex flex-wrap items-center gap-3 rounded-card bg-surface-2 px-4 py-3 sm:mx-6">
          <SparklesIcon className="h-5 w-5 text-violet" aria-hidden="true" />
          <p className="flex-1 text-sm text-body">{t('scoring_locked')}</p>
          <Button size="sm" variant="secondary" href="/dashboard/billing">{tc('upgrade')}</Button>
        </div>
      )}
      {q.isLoading ? <div className="p-6"><Skeleton className="h-48" /></div> : q.isError ? (
        <LoadError size="sm" title={t('load_failed')} description={crmErrorText(q.error, tc)} onRetry={() => q.refetch()} />
      ) : (
        <fieldset disabled={locked || !canEdit} className={cn('mt-4', locked && 'opacity-60')}>
          <ul className="divide-y divide-line-soft border-y border-line-soft">
            {SCORE_RULE_KEYS.map(k => {
              const r = rules[k]
              const per = PER_OCCURRENCE_RULES.includes(k)
              return (
                <li key={k} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3 sm:px-6">
                  <div className="min-w-0 flex-1 basis-40 sm:basis-56">
                    <p className="text-sm font-medium text-ink">{ts(`rule_${k}` as SKey)}</p>
                    <p className="text-xs text-muted">{ts(`rule_${k}_desc` as SKey)}</p>
                  </div>
                  <div className="order-last flex basis-full items-center gap-2 sm:order-none sm:basis-auto">
                    <div className="w-20 shrink-0"><Input size="sm" type="number" min={-100} max={100} value={r.points} aria-label={t('points_aria', { rule: ts(`rule_${k}` as SKey) })}
                      onChange={e => set(k, { points: Math.max(-100, Math.min(100, Math.round(Number(e.target.value) || 0))) })} className="tabular" dir="ltr" />
                    </div>
                    <span className="w-12 text-xs text-muted">{per ? t('per_item') : ''}</span>
                    <div className={cn('flex items-center gap-2', !per && 'invisible')} aria-hidden={!per || undefined}>
                      <span className="whitespace-nowrap text-xs text-muted">{t('col_cap')}</span>
                      <div className="w-20 shrink-0"><Input size="sm" type="number" min={0} max={100} value={r.cap} tabIndex={per ? undefined : -1} aria-label={t('cap_aria', { rule: ts(`rule_${k}` as SKey) })}
                        onChange={e => set(k, { cap: Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))) })} className="tabular" dir="ltr" /></div>
                    </div>
                  </div>
                  <Switch size="sm" checked={r.enabled} onChange={v => set(k, { enabled: v })} label={<span className="sr-only">{t('col_on')}</span>} />
                </li>
              )
            })}
          </ul>
          {canEdit && !locked && (
            <div className="flex flex-wrap justify-end gap-2 px-5 py-4 sm:px-6">
              <Button variant="ghost" onClick={() => setRules(DEFAULT_SCORE_RULES)}>{t('scoring_reset')}</Button>
              <Button loading={busy} onClick={save}>{t('scoring_save')}</Button>
            </div>
          )}
        </fieldset>
      )}
    </Card>
  )
}

export default function CrmSettingsPage() {
  const { t, fmtNumber } = useT(dict)
  const { t: tc } = useCrmT()
  const qc = useQueryClient()
  const access = useCrmAccess()
  const plan = usePlanFeatures()
  const q = useQuery<{ fields: FieldDef[]; limit: number; used_keys: string[] }>('crm-fields', () => axios.get('/api/crm/fields').then(r => r.data), { retry: false })
  const [modal, setModal] = useState<{ field: FieldDef | null; preset?: string } | null>(null)
  const [del, setDel] = useState<FieldDef | null>(null)
  const [busy, setBusy] = useState(false)
  const fields = q.data?.fields || []
  const max = q.data?.limit ?? plan.maxFields
  const atLimit = max >= 0 && fields.length >= max

  const remove = async () => {
    if (!del) return
    setBusy(true)
    try { await axios.delete(`/api/crm/fields/${del.id}`); toast.success(t('field_deleted')); qc.invalidateQueries('crm-fields'); setDel(null) } catch (e) { toast.error(crmErrorText(e, tc)) } finally { setBusy(false) }
  }

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('desc')} />
        {!access.canEdit && <Notice tone="info" icon={LockClosedIcon}>{tc('view_only')}</Notice>}

        <Card padding="none">
          <CardHeader className="px-5 pt-5 sm:px-6" title={t('fields_title')} subtitle={t('fields_sub', { key: '{key}' })} icon={AdjustmentsHorizontalIcon}
            action={access.canEdit && fields.length > 0 ? <Button size="sm" icon={PlusIcon} disabled={atLimit} onClick={() => setModal({ field: null })}>{t('fields_add')}</Button> : undefined} />
          {max >= 0 && fields.length > 0 && <p className="px-5 pt-2 text-xs text-muted sm:px-6">{t('fields_limit', { n: fmtNumber(fields.length), max: fmtNumber(max) })}</p>}
          <div className="mt-4">
            {q.isLoading ? <div className="space-y-2 px-6 pb-6">{[0, 1, 2].map(i => <Skeleton key={i} className="h-12" />)}</div> : q.isError ? (
              <LoadError size="sm" title={t('load_failed')} description={crmErrorText(q.error, tc)} onRetry={() => q.refetch()} />
            ) : fields.length === 0 ? (
              <EmptyState icon={VariableIcon} title={t('fields_empty_title')} description={t('fields_empty_desc')}
                action={access.canEdit ? <Button icon={PlusIcon} disabled={atLimit} onClick={() => setModal({ field: null })}>{t('fields_add')}</Button> : undefined} />
            ) : (
              <ul className="divide-y divide-line-soft border-t border-line-soft">
                {fields.map(f => (
                  <li key={f.id} className="flex items-center gap-3 px-5 py-3 sm:px-6">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-chip text-brand-ink"><VariableIcon className="h-[18px] w-[18px]" aria-hidden="true" /></span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-ink" dir="auto">{f.label}</p>
                      <p className="truncate text-xs text-muted"><code dir="ltr" className="font-mono">{`{${f.key}}`}</code>{f.type === 'select' && f.options.length ? ` · ${f.options.slice(0, 4).join(', ')}${f.options.length > 4 ? '…' : ''}` : ''}{f.type === 'currency' && f.currency ? ` · ${f.currency}` : ''}</p>
                    </div>
                    <Badge tone="neutral" size="sm">{t(`type_${f.type}` as Key)}</Badge>
                    {access.canEdit && (
                      <Dropdown label={t('field_edit')} align="end"
                        trigger={<span className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-surface-3 hover:text-ink"><EllipsisHorizontalIcon className="h-5 w-5" aria-hidden="true" /></span>}
                        items={[{ label: tc('edit'), icon: PencilIcon, onClick: () => setModal({ field: f }) }, { label: t('field_delete'), icon: TrashIcon, danger: true, divider: true, onClick: () => setDel(f) }]} />
                    )}
                  </li>
                ))}
              </ul>
            )}
            {access.canEdit && (q.data?.used_keys?.length || 0) > 0 && (
              <div className="border-t border-line-soft px-5 py-4 sm:px-6">
                <p className="text-xs text-muted">{t('used_keys')} <span className="text-muted/80">{t('used_keys_hint')}</span></p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {q.data!.used_keys.map(k => (
                    <button key={k} type="button" disabled={atLimit} onClick={() => setModal({ field: null, preset: k })}
                      className="inline-flex items-center gap-1 rounded-full border border-dashed border-line px-2.5 py-1 font-mono text-xs text-body transition hover:border-brand-teal hover:text-brand-ink disabled:opacity-50" dir="ltr">
                      <PlusIcon className="h-3 w-3" aria-hidden="true" />{k}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </Card>

        <ScoringCard enabled={plan.allowScoring} canEdit={access.canEdit} />
      </div>

      <FieldModal open={!!modal} onClose={() => setModal(null)} field={modal?.field || null} presetKey={modal?.preset} />
      <ConfirmDialog destructive open={!!del} onClose={() => setDel(null)} onConfirm={remove} loading={busy}
        title={t('field_delete_title', { name: del?.label || '' })} description={t('field_delete_desc')} confirmLabel={tc('delete')} cancelLabel={tc('cancel')} />
    </DashboardLayout>
  )
}
