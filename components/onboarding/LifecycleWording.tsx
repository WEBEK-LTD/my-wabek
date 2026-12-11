// Editor for the account's lifecycle stage wording (crm_settings.lifecycle_labels).
import { useEffect, useState } from 'react'
import { useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { Button, Card, Field, Input } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/onboarding/templates'
import crmCommon from '@/locales/dashboard/crm/common'
import { LIFECYCLE_STAGES } from '@/lib/crm/core'
import { useLifecycleLabels } from './useLifecycleLabels'

export function LifecycleWording({ canEdit }: { canEdit: boolean }) {
  const { t } = useT(messages)
  const { t: tc } = useT(crmCommon)
  const qc = useQueryClient()
  const { labels, loading } = useLifecycleLabels()
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  useEffect(() => { setDraft(labels) }, [labels])
  const save = async () => {
    setBusy(true)
    try { await axios.put('/api/crm/lifecycle-labels', { labels: draft }); await qc.invalidateQueries('crm-lifecycle-labels'); toast.success(t('lw_saved')) }
    catch { toast.error(t('lw_error')) } finally { setBusy(false) }
  }
  return (
    <Card>
      <h2 className="text-[15px] font-bold text-ink">{t('lw_title')}</h2>
      <p className="mt-1 text-[13px] text-body">{t('lw_desc')}</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {LIFECYCLE_STAGES.map(s => (
          <Field key={s} label={tc(`stage_${s}` as keyof typeof crmCommon.en)}>
            <Input value={draft[s] || ''} maxLength={40} disabled={!canEdit || loading} dir="auto"
              placeholder={tc(`stage_${s}` as keyof typeof crmCommon.en)} onChange={e => setDraft(d => ({ ...d, [s]: e.target.value }))} />
          </Field>
        ))}
      </div>
      {canEdit && <div className="mt-4 flex justify-end"><Button variant="secondary" loading={busy} onClick={save}>{t('lw_save')}</Button></div>}
    </Card>
  )
}
