// "Remind me" quick picks (in 1 h · tomorrow 9:00 · in 3 days · custom) for a
// customer or a conversation. Creates a reminder task assigned to the signed-in
// person; the reminder arrives in the bell, on the phone and by email.
import React, { useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { BellAlertIcon as AlarmClockIcon, CalendarDaysIcon, ClockIcon, SunIcon, UserCircleIcon } from '@heroicons/react/24/outline'
import { Button, Dropdown, Field, Input, Modal } from '@/components/ui'
import { remindPresetTime, type RemindPreset } from '@/lib/crm/core'
import { crmErrorText, fromLocalInput, toLocalInput, useCrmAccess, useCrmT, usePlanFeatures } from './shared'
import { useRefreshTasks } from './TaskModal'

export function RemindMeButton({ contactId, conversationId, contactLabel, variant = 'icon', showProfileLink }: {
  contactId: string | null | undefined
  conversationId?: string | null
  contactLabel: string
  variant?: 'icon' | 'button'
  showProfileLink?: boolean
}) {
  const { t, fmtDateTime, fmtRelative } = useCrmT()
  const access = useCrmAccess()
  const plan = usePlanFeatures()
  const refresh = useRefreshTasks()
  const [custom, setCustom] = useState(false)
  const [title, setTitle] = useState('')
  const [when, setWhen] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  if (!contactId || !access.canView || (plan.loaded && !plan.allowCrm)) return null

  const create = async (at: Date, what?: string) => {
    setBusy(true)
    setErr(null)
    try {
      await axios.post('/api/crm/tasks', {
        title: (what || '').trim() || t('remind_title_default', { name: contactLabel }),
        kind: 'reminder',
        due_at: at.toISOString(),
        remind_at: at.toISOString(),
        contact_id: contactId,
        conversation_id: conversationId || null,
      })
      toast.success(t('remind_set', { when: at.getTime() - Date.now() < 86400_000 ? fmtRelative(at) : fmtDateTime(at) }))
      refresh()
      setCustom(false)
    } catch (e) {
      const msg = crmErrorText(e, t)
      if (custom) setErr(msg)
      else toast.error(msg)
    } finally {
      setBusy(false)
    }
  }

  const pick = (p: RemindPreset) => create(remindPresetTime(p))
  const openCustom = () => {
    setTitle(t('remind_title_default', { name: contactLabel }))
    setWhen(toLocalInput(remindPresetTime('tomorrow')))
    setErr(null)
    setCustom(true)
  }

  const trigger = variant === 'icon'
    ? <span title={t('remind_me')} className="flex h-9 w-9 items-center justify-center rounded-btn text-muted transition hover:bg-surface-2 hover:text-ink"><AlarmClockIcon className="h-5 w-5" aria-hidden="true" /></span>
    : <span className="inline-flex h-11 items-center gap-2 rounded-btn border border-line bg-surface px-4 text-sm font-medium text-ink transition hover:border-line-strong"><AlarmClockIcon className="h-5 w-5 text-muted" aria-hidden="true" />{t('remind_me')}</span>

  const dropdown = (
    <Dropdown label={t('remind_me')} align="end" width="w-60" trigger={trigger}
      header={<p className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-muted">{t('remind_me')}</p>}
      items={[
        { label: t('remind_in_1h'), icon: ClockIcon, onClick: () => pick('in_1h'), disabled: busy || !access.canEdit },
        { label: t('remind_tomorrow'), icon: SunIcon, onClick: () => pick('tomorrow'), disabled: busy || !access.canEdit },
        { label: t('remind_in_3_days'), icon: CalendarDaysIcon, onClick: () => pick('in_3_days'), disabled: busy || !access.canEdit },
        { label: t('remind_custom'), icon: AlarmClockIcon, onClick: openCustom, disabled: busy || !access.canEdit, divider: true },
        ...(showProfileLink ? [{ label: t('open_profile'), icon: UserCircleIcon, href: `/dashboard/crm/contacts/${contactId}`, divider: true }] : []),
      ]} />
  )

  return (
    <>
      {dropdown}
      <Modal open={custom} onClose={() => setCustom(false)} title={t('remind_custom_title')} description={t('remind_custom_desc')} icon={AlarmClockIcon} size="sm"
        footer={<>
          <Button variant="secondary" onClick={() => setCustom(false)}>{t('cancel')}</Button>
          <Button loading={busy} onClick={() => {
            const iso = fromLocalInput(when)
            if (!iso || new Date(iso).getTime() < Date.now()) { setErr(t('task_due_past')); return }
            create(new Date(iso), title)
          }}>{t('remind_save')}</Button>
        </>}>
        <div className="space-y-4">
          <Field label={t('remind_what')}>
            <Input value={title} onChange={e => setTitle(e.target.value)} maxLength={200} dir="auto" />
          </Field>
          <Field label={t('remind_when')} error={err || undefined}>
            <Input type="datetime-local" value={when} onChange={e => setWhen(e.target.value)} dir="ltr" />
          </Field>
        </div>
      </Modal>
    </>
  )
}
