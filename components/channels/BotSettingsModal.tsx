// "Bots & AI" of one channel account (Dashboard → Channels). Saves
// channel_accounts.bot_settings through /api/channels/bot-settings.
import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { CpuChipIcon, InformationCircleIcon } from '@heroicons/react/24/outline'
import { Badge, Button, Field, Modal, Select, Skeleton, Switch } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/bots'
import type { ChannelBotKey, ChannelBotSettings } from '@/lib/channels/bot-routing'

interface BotData {
  accounts: { id: string; channel: string; name: string; status: string; settings: ChannelBotSettings }[]
  numbers: { id: string; name: string; ai_enabled: boolean; agent_enabled: boolean }[]
  plan: Record<'chatbot' | 'ai' | 'ai_agent' | 'automation' | 'ai_insights', boolean>
}

const PLAN_OF: Record<ChannelBotKey, keyof BotData['plan']> = { automation: 'automation', ai_insights: 'ai_insights', chatbot: 'chatbot', ai_reply: 'ai', ai_agent: 'ai_agent' }

export function BotSettingsModal({ account, canEdit, onClose }: { account: { id: string; name: string; channel: string } | null; canEdit: boolean; onClose: () => void }) {
  const { t } = useT(messages)
  const qc = useQueryClient()
  const { data, isLoading, error, refetch } = useQuery<BotData>('channel-bot-settings', () => axios.get('/api/channels/bot-settings').then(r => r.data), { enabled: !!account, retry: false })
  const [form, setForm] = useState<ChannelBotSettings | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!account || !data) { setForm(null); return }
    setForm(data.accounts.find(a => a.id === account.id)?.settings || null)
  }, [account, data])

  const set = (patch: Partial<ChannelBotSettings>) => setForm(f => (f ? { ...f, ...patch } : f))
  const needsNumber = !!form && ((form.ai_reply && data?.plan.ai !== false) || (form.ai_agent && data?.plan.ai_agent !== false))
  const number = data?.numbers.find(n => n.id === form?.config_instance_id) || null

  const save = async () => {
    if (!account || !form) return
    // An option the plan does not include is off, whatever was saved before.
    const settings = { ...form }
    for (const k of Object.keys(PLAN_OF) as ChannelBotKey[]) if (data && !data.plan[PLAN_OF[k]]) settings[k] = false
    if (needsNumber && !form.config_instance_id) { toast.error(t('err_number_required')); return }
    setSaving(true)
    try {
      await axios.put('/api/channels/bot-settings', { account_id: account.id, settings })
      toast.success(t('saved'))
      qc.invalidateQueries('channel-bot-settings')
      onClose()
    } catch (e) {
      const code = (e as { response?: { data?: { code?: string } } })?.response?.data?.code
      toast.error(code === 'number_required' ? t('err_number_required') : code === 'invalid_number' ? t('err_invalid_number') : t('err_generic'))
      if (code === 'invalid_number') void refetch()
    } finally { setSaving(false) }
  }

  const row = (k: ChannelBotKey) => {
    const allowed = data ? data.plan[PLAN_OF[k]] : true
    return (
      <li key={k} className="py-3">
        <Switch checked={!!form?.[k] && allowed} disabled={!canEdit || !allowed} onChange={v => set({ [k]: v } as Partial<ChannelBotSettings>)}
          label={<span className="flex flex-wrap items-center gap-2">{t(k)}{!allowed && <Badge size="sm" tone="neutral">{t('plan_locked')}</Badge>}</span>}
          description={t(`${k}_d` as 'automation_d')} />
      </li>
    )
  }

  const rules = account?.channel === 'instagram' || account?.channel === 'messenger' ? ['rule_meta', 'rule_optout'] : account?.channel === 'email' ? ['rule_email', 'rule_optout'] : account?.channel === 'sms' ? ['rule_sms'] : ['rule_optout']

  return (
    <Modal open={!!account} onClose={onClose} icon={CpuChipIcon} size="lg" title={account ? t('title', { name: account.name }) : ''} description={t('description')}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{t('cancel')}</Button>
        {canEdit && <Button loading={saving} disabled={!form} onClick={save}>{t('save')}</Button>}
      </>}>
      {isLoading || (!form && !error) ? (
        <div className="flex flex-col gap-4">{[0, 1, 2, 3].map(i => <Skeleton key={i} lines={2} />)}</div>
      ) : error || !form ? (
        <div className="flex flex-col items-start gap-3"><p className="text-sm text-danger">{t('load_error')}</p><Button size="sm" variant="secondary" onClick={() => refetch()}>{t('retry')}</Button></div>
      ) : (
        <div className="flex flex-col gap-5">
          <section>
            <h3 className="text-[13px] font-semibold uppercase tracking-wide text-muted">{t('sec_observe')}</h3>
            <ul className="divide-y divide-line-soft">{(['automation', 'ai_insights'] as const).map(row)}</ul>
          </section>
          <section>
            <h3 className="text-[13px] font-semibold uppercase tracking-wide text-muted">{t('sec_reply')}</h3>
            <ul className="divide-y divide-line-soft">{(['chatbot', 'ai_reply', 'ai_agent'] as const).map(row)}</ul>
          </section>
          {needsNumber && (
            data!.numbers.length ? (
              <Field label={t('number')} hint={t('number_hint')}>
                <Select value={form.config_instance_id || ''} disabled={!canEdit} placeholder={t('number_pick')}
                  options={data!.numbers.map(n => ({ value: n.id, label: n.name }))}
                  onChange={e => set({ config_instance_id: e.target.value || null })} />
              </Field>
            ) : <p className="text-sm text-warning">{t('no_numbers')}</p>
          )}
          {needsNumber && number && (
            <div className="flex flex-wrap gap-2">
              {!number.ai_enabled && <Badge tone="warning">{t('ai_off_badge')}</Badge>}
              {form.ai_agent && !number.agent_enabled && <Badge tone="warning">{t('agent_off_badge')}</Badge>}
            </div>
          )}
          <ul className="flex flex-col gap-2 rounded-xl bg-surface-2 p-3.5 text-[13px] leading-relaxed text-body">
            {rules.map(r => (
              <li key={r} className="flex items-start gap-2"><InformationCircleIcon className="mt-px h-4 w-4 shrink-0 text-muted" aria-hidden="true" /><span>{t(r as 'rule_meta')}</span></li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  )
}
