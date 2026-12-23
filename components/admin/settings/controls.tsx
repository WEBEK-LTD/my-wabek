import React from 'react'
import { Input, Switch } from '@/components/ui'
import { SettingRow } from '../shared'
import { useAdminT } from '../i18n'
import { NUMBER_SETTINGS, settingProblem, type NumberSetting } from '@/lib/setting-limits'
import messages from '@/locales/admin/settings/page'

export type Settings = Record<string, unknown>
export interface Bound { settings: Settings; set: (k: string, v: unknown) => void }

export const asBool = (v: unknown) => v === true || v === 'true'

export function ToggleRow({ k, label, desc, settings, set }: Bound & { k: string; label: string; desc?: string }) {
  return (
    <SettingRow label={label} description={desc}>
      <Switch checked={asBool(settings[k])} onChange={v => set(k, v)} aria-label={label} />
    </SettingRow>
  )
}

/** A setting of the table in lib/setting-limits.ts: an empty or impossible number is said here and not saved. */
export function NumberRow({ k, label, desc, settings, set, suffix }: Bound & { k: NumberSetting; label: string; desc?: string; suffix?: string }) {
  const { t } = useAdminT(messages)
  const id = `set-${k}`
  const raw = settings[k]
  const { min, max, def } = NUMBER_SETTINGS[k]
  const value = raw === null || raw === undefined ? def : raw as string | number
  const bad = !!settingProblem(k, value)
  return (
    <SettingRow label={label} description={desc} htmlFor={id}>
      <div className="w-32">
        <Input id={id} type="number" dir="ltr" size="sm" min={min} max={max} invalid={bad} aria-describedby={bad ? `${id}-err` : undefined}
          value={value} onChange={e => set(k, e.target.value)}
          endAdornment={suffix ? <span className="text-xs text-muted">{suffix}</span> : undefined} />
        {bad && <p id={`${id}-err`} role="alert" className="mt-1 text-xs text-danger">{t('numberRange', { min, max })}</p>}
      </div>
    </SettingRow>
  )
}

export function TextRow({ k, label, desc, placeholder, settings, set, ltr }: Bound & { k: string; label: string; desc?: string; placeholder?: string; ltr?: boolean }) {
  const id = `set-${k}`
  return (
    <SettingRow label={label} description={desc} htmlFor={id} stacked>
      <Input id={id} dir={ltr ? 'ltr' : undefined} value={(settings[k] as string) || ''} onChange={e => set(k, e.target.value)} placeholder={placeholder} />
    </SettingRow>
  )
}
