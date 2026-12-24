// A campaign whose WhatsApp number was deleted: how it goes on. Sending from
// another number is only ever the owner's own choice, and saving it does not start anything.
import { useState } from 'react'
import { useMutation, useQuery } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { DevicePhoneMobileIcon } from '@heroicons/react/24/outline'
import { Button, Select } from '@/components/ui'
import { Notice } from '@/components/settings/Shared'
import { formerNumberName, type FormerNumber } from '@/components/numbers/former-number'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/campaign-components'
import { friendlyError } from './shared'

interface CampaignOfDeletedNumber { id: string; template_name?: string | null; template_language?: string | null; former_number?: FormerNumber | null }

const kind = (n: { instance_type?: string | null; type?: string | null } | null | undefined) => ((n?.instance_type || n?.type) === 'wa_web' ? 'wa_web' : 'cloud_api')

export function DeletedNumberNotice({ campaign, canManage, onSaved }: { campaign: CampaignOfDeletedNumber; canManage: boolean; onSaved: () => void }) {
  const { t } = useT(messages)
  const [instanceId, setInstanceId] = useState('')
  const { data } = useQuery('instances', () => axios.get('/api/whatsapp/instances').then(r => r.data), { enabled: canManage })
  // The message was written for one kind of number: free text over WhatsApp Web, or Meta's templates.
  const wanted = campaign.former_number ? kind(campaign.former_number) : campaign.template_name ? 'cloud_api' : null
  const numbers: any[] = (data?.instances || []).filter((i: any) => i.status === 'connected' && (!wanted || kind(i) === wanted))

  // A template exists in one WhatsApp Business account only.
  const needsTemplate = !!campaign.template_name && !!instanceId
  const { data: tpl, isLoading: tplLoading } = useQuery(
    ['wa-templates', instanceId],
    () => axios.get(`/api/whatsapp/templates?instance_id=${instanceId}`).then(r => r.data),
    { enabled: needsTemplate, retry: false },
  )
  const hasTemplate = !needsTemplate || (tpl?.templates || []).some((x: any) =>
    x.name === campaign.template_name && x.status === 'APPROVED' && (!campaign.template_language || x.language === campaign.template_language))

  const save = useMutation(() => axios.put(`/api/campaigns/${campaign.id}`, { instance_id: instanceId }), {
    onSuccess: () => { toast.success(t('dn_saved')); onSaved() },
    onError: (e: unknown) => { toast.error(friendlyError(e, t('dn_failed'))) },
  })

  return (
    <Notice tone="warning" icon={DevicePhoneMobileIcon} title={t('dn_title', { name: formerNumberName(campaign.former_number) })}>
      <p>{t('dn_body')}</p>
      {canManage && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {numbers.length > 0 && (
            <>
              <div className="w-full sm:w-64">
                <Select size="sm" aria-label={t('dn_choose')} placeholder={t('dn_choose')} value={instanceId} onChange={e => setInstanceId(e.target.value)}
                  options={numbers.map(i => ({ value: i.id, label: i.display_name || i.phone_number }))} />
              </div>
              <Button size="sm" loading={save.isLoading} disabled={!instanceId || tplLoading || !hasTemplate} onClick={() => save.mutate()}>{t('dn_use')}</Button>
            </>
          )}
          <Button size="sm" variant="secondary" href="/dashboard/instances">{t('dn_numbers')}</Button>
        </div>
      )}
      {instanceId && !tplLoading && !hasTemplate && (
        <p role="alert" className="mt-2 font-medium">{t('dn_no_template', { name: `\u2066${campaign.template_name}${campaign.template_language ? ` · ${campaign.template_language}` : ''}\u2069` })}</p>
      )}
    </Notice>
  )
}
