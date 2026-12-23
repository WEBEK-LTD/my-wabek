// Create / edit a task (title, details, due date, reminder, priority, assignee).
import React, { useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import toast from 'react-hot-toast'
import { useQueryClient } from 'react-query'
import { CheckCircleIcon, UserIcon } from '@heroicons/react/24/outline'
import { Button, Field, Input, Modal, Select, Textarea } from '@/components/ui'
import { TASK_PRIORITIES, remindPresetTime } from '@/lib/crm/core'
import { crmErrorText, formerMember, fromLocalInput, toLocalInput, usePeople, useCrmT, type CrmKey } from './shared'
import { contactLabel as contactText } from '@/lib/channels/phone-display'

export interface TaskLike {
  id: string
  title: string
  description: string | null
  priority: string
  due_at: string | null
  remind_at: string | null
  assignee_id: string | null
  contact_id: string | null
  deal_id?: string | null
  conversation_id?: string | null
  contact?: { id: string; name: string | null; phone: string } | null
  /** `former`: left the team since. */
  assignee?: { id: string; name: string; former?: boolean } | null
}

type RemMode = 'none' | 'at_due' | '15m' | '1h' | '1d' | 'custom'
const OFFSETS: Record<string, number> = { at_due: 0, '15m': 15 * 60_000, '1h': 3600_000, '1d': 86400_000 }

function modeFor(task: TaskLike | null): RemMode {
  if (!task) return 'at_due'
  if (!task.remind_at) return 'none'
  if (!task.due_at) return 'custom'
  const diff = new Date(task.due_at).getTime() - new Date(task.remind_at).getTime()
  const hit = Object.entries(OFFSETS).find(([, ms]) => ms === diff)
  return (hit?.[0] as RemMode) || 'custom'
}

/** Invalidate every task list the CRM shows. */
export function useRefreshTasks() {
  const qc = useQueryClient()
  return () => {
    qc.invalidateQueries('crm-tasks')
    qc.invalidateQueries('crm-contact')
    qc.invalidateQueries('crm-timeline')
  }
}

export function TaskModal({ open, onClose, task, defaults, contactLabel }: {
  open: boolean
  onClose: () => void
  /** Editing this task; null = create. */
  task?: TaskLike | null
  /** Links for a new task (contact / deal / conversation). */
  defaults?: { contact_id?: string | null; deal_id?: string | null; conversation_id?: string | null; title?: string }
  contactLabel?: string
}) {
  const { t } = useCrmT()
  const { people, me } = usePeople(open)
  const refresh = useRefreshTasks()
  const [title, setTitle] = useState('')
  const [desc, setDesc] = useState('')
  const [due, setDue] = useState('')
  const [rem, setRem] = useState<RemMode>('at_due')
  const [remAt, setRemAt] = useState('')
  const [priority, setPriority] = useState('normal')
  const [assignee, setAssignee] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    setErr(null)
    setTitle(task?.title || defaults?.title || '')
    setDesc(task?.description || '')
    setDue(task ? toLocalInput(task.due_at) : toLocalInput(remindPresetTime('tomorrow')))
    setRem(modeFor(task || null))
    setRemAt(toLocalInput(task?.remind_at))
    setPriority(task?.priority || 'normal')
    setAssignee(task ? task.assignee_id || '' : '')
  }, [open, task, defaults?.title])

  // A new task is for the person who writes it, once: "Unassigned" can be chosen after that.
  const suggested = useRef(false)
  useEffect(() => {
    if (!open) suggested.current = false
    else if (!task && me && !suggested.current) { suggested.current = true; setAssignee(me) }
  }, [open, task, me])

  const remindIso = useMemo(() => {
    if (rem === 'none') return null
    if (rem === 'custom') return fromLocalInput(remAt)
    const d = fromLocalInput(due)
    return d ? new Date(new Date(d).getTime() - OFFSETS[rem]).toISOString() : null
  }, [rem, remAt, due])

  const save = async () => {
    if (!title.trim()) { setErr(t('task_title_required')); return }
    if (rem === 'custom' && !remindIso) { setErr(t('rem_time_required')); return }
    if (remindIso && !task && new Date(remindIso).getTime() < Date.now() - 60_000) { setErr(t('task_due_past')); return }
    setBusy(true)
    setErr(null)
    const body = {
      title: title.trim(),
      description: desc.trim() || null,
      due_at: fromLocalInput(due),
      remind_at: remindIso,
      priority,
      assignee_id: assignee || null,
      ...(task ? {} : {
        contact_id: defaults?.contact_id || null,
        deal_id: defaults?.deal_id || null,
        conversation_id: defaults?.conversation_id || null,
      }),
    }
    try {
      if (task) await axios.patch(`/api/crm/tasks/${task.id}`, body)
      else await axios.post('/api/crm/tasks', body)
      toast.success(task ? t('task_saved') : t('task_created'))
      refresh()
      onClose()
    } catch (e) {
      setErr(crmErrorText(e, t))
    } finally {
      setBusy(false)
    }
  }

  const remOptions: Array<{ value: RemMode; label: string; disabled?: boolean }> = [
    { value: 'none', label: t('rem_none') },
    { value: 'at_due', label: t('rem_at_due'), disabled: !due },
    { value: '15m', label: t('rem_15m'), disabled: !due },
    { value: '1h', label: t('rem_1h'), disabled: !due },
    { value: '1d', label: t('rem_1d'), disabled: !due },
    { value: 'custom', label: t('rem_custom') },
  ]
  // A relative reminder without a due date falls back to a set time.
  const remValue: RemMode = !due && rem !== 'none' && rem !== 'custom' ? 'none' : rem
  const linked = task?.contact || null

  return (
    <Modal open={open} onClose={onClose} title={task ? t('task_edit') : t('task_new')} icon={CheckCircleIcon} size="md"
      footer={<>
        <Button variant="secondary" onClick={onClose}>{t('cancel')}</Button>
        <Button loading={busy} onClick={save}>{task ? t('task_save') : t('task_create')}</Button>
      </>}>
      <form className="space-y-4" onSubmit={e => { e.preventDefault(); save() }}>
        {(contactLabel || linked) && (
          <p className="flex items-center gap-2 rounded-card bg-surface-2 px-3 py-2 text-sm text-body">
            <UserIcon className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
            <span className="text-muted">{t('task_customer')}:</span>
            <bdi className="truncate font-medium text-ink">{contactLabel || contactText(linked, '—')}</bdi>
          </p>
        )}
        <Field label={t('task_title')} required error={err && !title.trim() ? err : undefined}>
          <Input value={title} onChange={e => setTitle(e.target.value)} maxLength={200} placeholder={t('task_title_ph')} autoFocus dir="auto" />
        </Field>
        <Field label={t('task_desc')}>
          <Textarea rows={3} value={desc} onChange={e => setDesc(e.target.value)} maxLength={4000} placeholder={t('task_desc_ph')} dir="auto" />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('task_due')} hint={!due ? t('task_no_due') : undefined}>
            <Input type="datetime-local" value={due} onChange={e => setDue(e.target.value)} dir="ltr" />
          </Field>
          <Field label={t('task_reminder')}>
            <Select value={remValue} onChange={e => { setRem(e.target.value as RemMode); if (e.target.value === 'custom' && !remAt) setRemAt(due) }}
              options={remOptions} />
          </Field>
        </div>
        {remValue === 'custom' && (
          <Field label={t('rem_time')}>
            <Input type="datetime-local" value={remAt} onChange={e => setRemAt(e.target.value)} dir="ltr" />
          </Field>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('task_priority')}>
            <Select value={priority} onChange={e => setPriority(e.target.value)}
              options={TASK_PRIORITIES.map(p => ({ value: p, label: t(`prio_${p}` as CrmKey) }))} />
          </Field>
          <Field label={t('task_assignee')}>
            <Select value={assignee} onChange={e => setAssignee(e.target.value)}
              options={[{ value: '', label: t('unassigned') }, ...people.map(p => ({ value: p.id, label: p.id === me ? t('me_suffix', { name: p.name }) : p.name })), ...formerMember(people, assignee, task?.assignee?.name ? t('former_named', { name: task.assignee.name }) : t('former_member'))]} />
          </Field>
        </div>
        {err && title.trim() && <p role="alert" className="text-sm text-danger">{err}</p>}
        <button type="submit" className="hidden" aria-hidden="true" tabIndex={-1} />
      </form>
    </Modal>
  )
}
