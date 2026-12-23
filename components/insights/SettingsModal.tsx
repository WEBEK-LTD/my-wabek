// Insights settings: automatic "at risk" lifecycle update, photo matching mode.
import React, { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { Cog6ToothIcon } from '@heroicons/react/24/outline'
import { Button, Field, Modal, NumberInput, Select, Switch } from '@/components/ui'
import type { InsightSettings } from '@/lib/insights/settings'
import { insErrorText, useInsT } from './shared'

export function SettingsModal({ open, onClose, value, features }: { open: boolean; onClose: () => void; value: InsightSettings; features: { churn: boolean; photo: boolean } }) {
  const { t } = useInsT()
  const qc = useQueryClient()
  const [s, setS] = useState<InsightSettings>(value)
  useEffect(() => { if (open) setS(value) }, [open, value])
  const save = useMutation(() => axios.put('/api/crm/insights/settings', s), {
    onSuccess: () => { toast.success(t('saved')); qc.invalidateQueries('insights-overview'); onClose() },
    onError: (e: unknown) => { toast.error(insErrorText(e, t)) },
  })
  return (
    <Modal open={open} onClose={onClose} title={t('settings_title')} icon={Cog6ToothIcon} size="md"
      footer={<><Button variant="secondary" onClick={onClose}>{t('cancel')}</Button><Button loading={save.isLoading} onClick={() => save.mutate()}>{t('save')}</Button></>}>
      <div className="space-y-5">
        {features.churn && (
          <div className="space-y-3 rounded-xl border border-line-soft bg-surface-2 p-3.5">
            <Switch checked={s.auto_at_risk} onChange={v => setS(x => ({ ...x, auto_at_risk: v }))} label={t('s_auto_at_risk')} description={t('s_auto_at_risk_desc')} />
            {s.auto_at_risk && (
              <Field label={t('s_threshold')}>
                <NumberInput min={30} max={100} value={s.at_risk_threshold} onChange={n => setS(x => ({ ...x, at_risk_threshold: Math.round(n) }))} />
              </Field>
            )}
          </div>
        )}
        {features.photo && (
          <div className="space-y-3">
            <Field label={t('s_photo_mode')}>
              <Select value={s.photo_mode} onChange={e => setS(x => ({ ...x, photo_mode: e.target.value as InsightSettings['photo_mode'] }))}
                options={[{ value: 'off', label: t('s_photo_off') }, { value: 'suggest', label: t('s_photo_suggest') }, { value: 'auto', label: t('s_photo_auto') }]} />
            </Field>
            {s.photo_mode !== 'off' && (
              <div className="grid grid-cols-2 gap-3">
                <Field label={t('s_photo_max')}>
                  <NumberInput min={1} max={5} value={s.photo_max_products} onChange={n => setS(x => ({ ...x, photo_max_products: Math.round(n) }))} />
                </Field>
                <Field label={t('s_photo_min')} hint={t('s_photo_min_hint')}>
                  <NumberInput min={5} max={95} value={s.photo_min_score} onChange={n => setS(x => ({ ...x, photo_min_score: Math.round(n) }))} />
                </Field>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  )
}
