// Create / edit a branch: details, WhatsApp number, opening hours, team.
import React, { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { MapPinIcon, PlusIcon, XMarkIcon } from '@heroicons/react/24/outline'
import { Avatar, Button, Field, Input, Modal, Select, Switch } from '@/components/ui'
import { errorBody } from '@/components/campaigns/shared'
import { usePeople } from '@/components/crm/shared'
import { useT } from '@/lib/i18n-local'
import { WEEKDAYS, type Hours, type Weekday } from '@/lib/crm-branches/core'
import dict from '@/locales/dashboard/insights/branches'

export interface Branch {
  id: string; name: string; code: string | null; region: string | null
  address: { line?: string; city?: string; region?: string; postal_code?: string; country?: string; map_url?: string } | null
  hours: Hours; timezone: string; phone: string | null; instance_id: string | null; is_active: boolean
  members?: Array<{ member_id: string; role: 'manager' | 'member' }>
}

const browserTz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } catch { return 'UTC' } }
const ZONES = (() => { try { return (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') || [] } catch { return [] } })()

export function BranchForm({ open, onClose, branch, onSaved, isAdmin }: { open: boolean; onClose: () => void; branch: Branch | null; onSaved: () => void; isAdmin: boolean }) {
  const { t } = useT(dict)
  const { people } = usePeople(open)
  const inst = useQuery<{ instances: Array<{ id: string; display_name?: string; name?: string; phone_number?: string }> }>('instances', () => axios.get('/api/whatsapp/instances').then(r => r.data), { enabled: open, retry: false })
  const [f, setF] = useState({ name: '', code: '', region: '', phone: '', instance_id: '', timezone: browserTz(), is_active: true, line: '', city: '', country: '', map_url: '' })
  const [hours, setHours] = useState<Hours>({})
  const [team, setTeam] = useState<Record<string, 'manager' | 'member' | ''>>({})
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => {
    if (!open) return
    setF({
      name: branch?.name || '', code: branch?.code || '', region: branch?.region || '', phone: branch?.phone || '', instance_id: branch?.instance_id || '',
      timezone: branch?.timezone || browserTz(), is_active: branch?.is_active ?? true,
      line: branch?.address?.line || '', city: branch?.address?.city || '', country: branch?.address?.country || '', map_url: branch?.address?.map_url || '',
    })
    setHours(branch?.hours || { mon: [{ open: '09:00', close: '17:00' }], tue: [{ open: '09:00', close: '17:00' }], wed: [{ open: '09:00', close: '17:00' }], thu: [{ open: '09:00', close: '17:00' }], fri: [{ open: '09:00', close: '17:00' }] })
    setTeam(Object.fromEntries((branch?.members || []).map(m => [m.member_id, m.role])))
    setErr(null)
  }, [open, branch])
  const members = useMemo(() => people.filter(p => p.role !== 'owner'), [people])
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF(x => ({ ...x, [k]: e.target.value }))
  const setDay = (d: Weekday, list: Array<{ open: string; close: string }>) => setHours(h => ({ ...h, [d]: list }))
  const save = useMutation(() => {
    const body: Record<string, unknown> = {
      name: f.name, code: f.code, region: f.region, phone: f.phone, instance_id: f.instance_id || null, timezone: f.timezone, is_active: f.is_active,
      address: { line: f.line, city: f.city, country: f.country, map_url: f.map_url }, hours,
    }
    if (isAdmin) body.members = Object.entries(team).filter(([, r]) => r).map(([member_id, role]) => ({ member_id, role }))
    if (branch) return axios.patch(`/api/crm/branches/${branch.id}`, body)
    const { members: m, ...create } = body
    return axios.post('/api/crm/branches', create).then(async r => { if (isAdmin && Array.isArray(m) && m.length) await axios.patch(`/api/crm/branches/${r.data.branch.id}`, { members: m }); return r })
  }, {
    onSuccess: () => { toast.success(branch ? t('saved') : t('created')); onSaved(); onClose() },
    onError: (e: unknown) => {
      const code = (errorBody(e) as { code?: string } | undefined)?.code || ''
      const map: Record<string, string> = { invalid_name: t('err_invalid_name'), invalid_code: t('err_invalid_code'), invalid_hours: t('err_invalid_hours'), invalid_timezone: t('err_invalid_timezone'), duplicate_code: t('err_duplicate_code'), plan_limit: t('err_plan_limit'), invalid_member: t('err_invalid_member'), member_forbidden: t('err_forbidden') }
      setErr(map[code] || t('err_generic'))
    },
  })
  return (
    <Modal open={open} onClose={onClose} title={branch ? t('form_edit') : t('form_new')} icon={MapPinIcon} size="xl"
      footer={<><Button variant="secondary" onClick={onClose}>{t('cancel')}</Button><Button loading={save.isLoading} disabled={!f.name.trim()} onClick={() => save.mutate()}>{branch ? t('save') : t('create')}</Button></>}>
      <div className="space-y-5">
        {err && <p role="alert" className="rounded-xl border border-danger/30 bg-danger-bg px-3.5 py-2.5 text-sm text-danger">{err}</p>}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t('f_name')} required><Input value={f.name} onChange={set('name')} maxLength={120} dir="auto" autoFocus /></Field>
          <Field label={t('f_code')} hint={t('f_code_hint')}><Input value={f.code} onChange={set('code')} maxLength={20} dir="ltr" /></Field>
          <Field label={t('f_region')}><Input value={f.region} onChange={set('region')} maxLength={80} dir="auto" /></Field>
          <Field label={t('f_phone')}><Input value={f.phone} onChange={set('phone')} maxLength={40} dir="ltr" inputMode="tel" /></Field>
          <Field label={t('f_instance')} hint={t('f_instance_hint')}>
            <Select value={f.instance_id} onChange={set('instance_id')} options={[{ value: '', label: t('f_instance_none') }, ...(inst.data?.instances || []).map(i => ({ value: i.id, label: i.display_name || i.name || (i.phone_number ? `+${i.phone_number}` : i.id.slice(0, 8)) }))]} />
          </Field>
          <Field label={t('f_timezone')}>
            {ZONES.length ? <Select value={f.timezone} onChange={set('timezone')} options={ZONES.map(z => ({ value: z, label: z }))} /> : <Input value={f.timezone} onChange={set('timezone')} dir="ltr" />}
          </Field>
        </div>
        <fieldset className="grid gap-3 sm:grid-cols-4">
          <legend className="mb-2 text-sm font-medium text-ink sm:col-span-4">{t('f_address')}</legend>
          <Input className="sm:col-span-2" value={f.line} onChange={set('line')} aria-label={t('f_address')} dir="auto" />
          <Input value={f.city} onChange={set('city')} aria-label={t('f_city')} placeholder={t('f_city')} dir="auto" />
          <Input value={f.country} onChange={set('country')} aria-label={t('f_country')} placeholder={t('f_country')} dir="auto" />
          <Input className="sm:col-span-4" value={f.map_url} onChange={set('map_url')} aria-label={t('f_map')} placeholder={`${t('f_map')} (https://)`} dir="ltr" />
        </fieldset>
        <fieldset>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <legend className="text-sm font-medium text-ink">{t('hours')}</legend>
            <Button type="button" size="sm" variant="ghost" onClick={() => setHours(h => ({ ...h, tue: h.mon || [], wed: h.mon || [], thu: h.mon || [], fri: h.mon || [] }))}>{t('copy_monday')}</Button>
          </div>
          <ul className="divide-y divide-line-soft rounded-card border border-line">
            {WEEKDAYS.map(d => {
              const list = hours[d] || []
              return (
                <li key={d} className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center">
                  <span className="w-28 shrink-0 text-sm font-medium text-ink">{t(d)}</span>
                  <div className="flex flex-1 flex-wrap items-center gap-2">
                    {list.length === 0 && <span className="text-sm text-muted">{t('closed')}</span>}
                    {list.map((iv, i) => (
                      <span key={i} className="inline-flex items-center gap-1 rounded-xl bg-surface-2 px-1.5 py-1" dir="ltr">
                        <input type="time" aria-label={`${t(d)} open`} value={iv.open} onChange={e => setDay(d, list.map((x, j) => (j === i ? { ...x, open: e.target.value } : x)))} className="rounded-lg border border-line bg-surface px-1.5 py-1 text-sm text-ink" />
                        <span className="text-muted">–</span>
                        <input type="time" aria-label={`${t(d)} close`} value={iv.close} onChange={e => setDay(d, list.map((x, j) => (j === i ? { ...x, close: e.target.value } : x)))} className="rounded-lg border border-line bg-surface px-1.5 py-1 text-sm text-ink" />
                        <button type="button" aria-label={t('remove_interval')} onClick={() => setDay(d, list.filter((_, j) => j !== i))} className="rounded p-1 text-muted hover:text-danger"><XMarkIcon className="h-4 w-4" /></button>
                      </span>
                    ))}
                    {list.length < 4 && <Button type="button" size="sm" variant="ghost" icon={PlusIcon} onClick={() => setDay(d, [...list, list.length ? { open: '14:00', close: '18:00' } : { open: '09:00', close: '17:00' }])}>{t('add_interval')}</Button>}
                  </div>
                </li>
              )
            })}
          </ul>
        </fieldset>
        {isAdmin && members.length > 0 && (
          <fieldset>
            <legend className="text-sm font-medium text-ink">{t('team_title')}</legend>
            <p className="mb-2 text-xs text-muted">{t('team_hint')}</p>
            <ul className="divide-y divide-line-soft rounded-card border border-line">
              {members.map(p => (
                <li key={p.id} className="flex items-center gap-3 px-3 py-2">
                  <Avatar name={p.name} src={p.avatar_url} size="sm" />
                  <span className="min-w-0 flex-1 truncate text-sm text-ink" dir="auto">{p.name}</span>
                  <div className="w-44">
                    <Select size="sm" aria-label={p.name} value={team[p.id] || ''} onChange={e => setTeam(x => ({ ...x, [p.id]: e.target.value as 'manager' | 'member' | '' }))}
                      options={[{ value: '', label: t('role_none') }, { value: 'member', label: t('member') }, { value: 'manager', label: t('manager') }]} />
                  </div>
                </li>
              ))}
            </ul>
          </fieldset>
        )}
        <Switch checked={f.is_active} onChange={v => setF(x => ({ ...x, is_active: v }))} label={t('f_active')} />
      </div>
    </Modal>
  )
}
