import { useEffect, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { AdjustmentsHorizontalIcon, BriefcaseIcon, Cog6ToothIcon, DocumentTextIcon, LockClosedIcon } from '@heroicons/react/24/outline'
import { Button, Card, CardHeader, Checkbox, Field, Input, Select, Switch, cn } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/crm-integrations/connectors'
import { ADVANCED_SETTINGS, type ProviderDef } from '@/lib/integrations/registry'
import type { DetailResponse } from './DetailOverview'
import { errMessage } from './shared'
import { TurnOnSync } from './TurnOnSync'

type Key = keyof typeof messages.en
/* eslint-disable @typescript-eslint/no-explicit-any */

export function SettingsTab({ data, def, canEdit, onSaved }: { data: DetailResponse; def: ProviderDef; canEdit: boolean; onSaved: () => void }) {
  const { t, locale } = useT(messages)
  const c = data.connection
  const s = c.settings || {}
  const adv = ADVANCED_SETTINGS[def.id] || []
  const [form, setForm] = useState<Record<string, any>>({})
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setForm({
      display_name: c.display_name || '', sync_contacts: s.sync_contacts !== false, two_way: s.two_way !== false,
      cod_handoff: s.cod_handoff !== false, auto_invoice_on: s.auto_invoice_on || 'off', einvoice: s.einvoice === true, deal_won: s.deal_won || 'off',
      default_weight_kg: String(s.default_weight_kg || 1), advanced: { ...(s.advanced || {}) },
    })
  }, [c.id, c.settings]) // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k: string, v: any) => setForm(f => ({ ...f, [k]: v }))
  const setAdv = (k: string, v: any) => setForm(f => ({ ...f, advanced: { ...(f.advanced || {}), [k]: v } }))
  const save = async () => {
    setSaving(true)
    try {
      const body: Record<string, unknown> = { display_name: form.display_name, sync_contacts: form.sync_contacts }
      if (def.capabilities.includes('cod_confirmation')) body.cod_handoff = form.cod_handoff
      if (def.category === 'crm') { body.two_way = form.two_way; body.deal_won = form.deal_won }
      if (def.category === 'accounting') { body.auto_invoice_on = form.auto_invoice_on; body.einvoice = form.einvoice; body.deal_won = form.deal_won }
      if (def.category === 'shipping') body.default_weight_kg = form.default_weight_kg
      if (adv.length) body.advanced = form.advanced
      await axios.patch(`/api/integrations/connections/${c.id}`, body)
      toast.success(t('s_saved'))
      onSaved()
    } catch (e) { toast.error(errMessage(e, t as never)) }
    finally { setSaving(false) }
  }
  const einvoiceAllowed = data.gate.features.allow_einvoicing
  const names = (def.einvoice || []).map(p => t(`ei_${p}` as Key))
  const paths = (() => { try { return new Intl.ListFormat(locale, { type: 'conjunction' }).format(names) } catch { return names.join(', ') } })()
  const ro = !canEdit

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
      <Card>
        <CardHeader icon={Cog6ToothIcon} title={t('s_general')} />
        <div className="mt-4 space-y-4">
          <Field label={t('s_display_name')}><Input value={form.display_name || ''} onChange={e => set('display_name', e.target.value)} maxLength={120} disabled={ro} /></Field>
          {def.category !== 'shipping' && (
            <Switch checked={!!form.sync_contacts} onChange={v => set('sync_contacts', v)} disabled={ro}
              label={t('s_sync_contacts')} description={t('s_sync_contacts_desc', { name: def.name })} />
          )}
          {def.capabilities.includes('cod_confirmation') && (
            <div>
              <Switch checked={!!form.cod_handoff} onChange={v => set('cod_handoff', v)} disabled={ro}
                label={t('s_cod_handoff')} description={t('s_cod_handoff_desc')} />
              <a href="/dashboard/crm/cod" className="ms-14 mt-1 inline-block text-sm text-link hover:text-link-hover">{t('s_cod_open')}</a>
            </div>
          )}
          {def.category === 'shipping' && (
            <Field label={t('s_weight')}><Input dir="ltr" type="number" min={0.1} step={0.1} value={form.default_weight_kg || ''} onChange={e => set('default_weight_kg', e.target.value)} disabled={ro} /></Field>
          )}
          {c.import_only && (
            <div className={cn('flex flex-col items-start gap-3 rounded-card p-3 text-sm', data.gate.features.allow_crm_connectors ? 'bg-chip text-chip-ink' : 'bg-warning-bg text-warning')}>
              <p>{t(data.gate.features.allow_crm_connectors ? 's_import_only_ready' : 's_import_only')}</p>
              {data.gate.features.allow_crm_connectors && canEdit && <TurnOnSync id={c.id} onDone={onSaved} />}
            </div>
          )}
        </div>
      </Card>

      {def.category === 'accounting' && def.capabilities.includes('invoice_from_order') && (
        <Card>
          <CardHeader icon={DocumentTextIcon} title={t('s_accounting')} />
          <div className="mt-4 space-y-4">
            <Field label={t('s_auto_invoice')} hint={t('s_auto_invoice_hint')}>
              <Select value={form.auto_invoice_on || 'off'} onChange={e => set('auto_invoice_on', e.target.value)} disabled={ro}
                options={[{ value: 'off', label: t('s_auto_off') }, { value: 'confirmed', label: t('s_auto_confirmed') }, { value: 'delivered', label: t('s_auto_delivered') }]} />
            </Field>
            <Field label={t('s_deal_won')}>
              <Select value={form.deal_won || 'off'} onChange={e => set('deal_won', e.target.value)} disabled={ro}
                options={[{ value: 'off', label: t('s_deal_off') }, { value: 'invoice', label: t('s_deal_invoice') }]} />
            </Field>
            {def.einvoice?.length ? (
              einvoiceAllowed
                ? <Switch checked={!!form.einvoice} onChange={v => set('einvoice', v)} disabled={ro} label={t('s_einvoice')} description={t('s_einvoice_desc', { name: def.name, paths })} />
                : <p className="flex items-start gap-2 rounded-card bg-surface-2 p-3 text-sm text-muted"><LockClosedIcon className="h-4 w-4 shrink-0" aria-hidden="true" />{t('s_einvoice_locked')}</p>
            ) : null}
          </div>
        </Card>
      )}

      {def.category === 'crm' && !c.import_only && (
        <Card>
          <CardHeader icon={BriefcaseIcon} title={t('s_deals')} />
          <div className="mt-4 space-y-4">
            <Switch checked={!!form.two_way} onChange={v => set('two_way', v)} disabled={ro} label={t('s_two_way')} description={t('s_two_way_desc', { name: def.name })} />
            <Field label={t('s_deal_won')} hint={t('s_deal_won_hint')}>
              <Select value={form.deal_won || 'off'} onChange={e => set('deal_won', e.target.value)} disabled={ro}
                options={[{ value: 'off', label: t('s_deal_off') }, { value: 'sale_order', label: def.id === 'odoo' && form.advanced?.deal_target === 'invoice' ? t('s_deal_invoice') : t('s_deal_sale_order') }]} />
            </Field>
          </div>
        </Card>
      )}

      {adv.length > 0 && (
        <Card className="xl:col-span-2">
          <CardHeader icon={AdjustmentsHorizontalIcon} title={t('s_advanced')} subtitle={t('s_advanced_desc')} />
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {adv.map(f => f.type === 'checkbox' ? (
              <Checkbox key={f.key} label={t(`f_${f.key}` as Key)} checked={form.advanced?.[f.key] === true} onChange={e => setAdv(f.key, e.target.checked)} disabled={ro} />
            ) : f.type === 'select' ? (
              <Field key={f.key} label={t(`f_${f.key}` as Key)}>
                <Select value={form.advanced?.[f.key] || ''} onChange={e => setAdv(f.key, e.target.value)} disabled={ro}
                  options={[{ value: '', label: t('s_default') }, ...(f.options || []).map(o => ({ value: o.value, label: (messages.en as Record<string, string>)[`opt_${o.value}`] ? t(`opt_${o.value}` as Key) : o.label }))]} />
              </Field>
            ) : (
              <Field key={f.key} label={t(`f_${f.key}` as Key)}>
                <Input dir={/phone|country|id|code|percent|currency/.test(f.key) ? 'ltr' : 'auto'} value={form.advanced?.[f.key] || ''} placeholder={f.placeholder} onChange={e => setAdv(f.key, e.target.value)} disabled={ro} />
              </Field>
            ))}
          </div>
        </Card>
      )}

      {canEdit && (
        <div className="xl:col-span-2 flex justify-end">
          <Button onClick={save} loading={saving}>{t('s_save')}</Button>
        </div>
      )}
    </div>
  )
}
