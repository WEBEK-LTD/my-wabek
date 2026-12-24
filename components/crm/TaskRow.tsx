// One task in a list: complete checkbox, title, due / reminder, customer,
// assignee, priority, and an actions menu (edit · snooze · delete).
import React, { useState } from 'react'
import Link from 'next/link'
import axios from 'axios'
import toast from 'react-hot-toast'
import {
  BellAlertIcon, CalendarDaysIcon, ClockIcon, EllipsisHorizontalIcon, PencilIcon, SunIcon, TrashIcon, UserIcon, ArrowUturnLeftIcon,
} from '@heroicons/react/24/outline'
import { CheckIcon } from '@heroicons/react/20/solid'
import { Badge, ConfirmDialog, Dropdown, cn } from '@/components/ui'
import { remindPresetTime, taskBucket, type RemindPreset } from '@/lib/crm/core'
import { PersonChip, PriorityBadge, contactName, crmErrorText, useCrmT } from './shared'
import type { TaskLike } from './TaskModal'
import { useRefreshTasks } from './TaskModal'

export interface TaskRowData extends TaskLike {
  status: string
  kind?: string
  reminder_sent_at?: string | null
  completed_at?: string | null
  assignee?: { id: string; name: string; avatar_url: string | null; former?: boolean } | null
}

export function TaskRow({ task, me, canEdit, onEdit, hideContact, compact, full }: {
  task: TaskRowData
  me: string
  canEdit: boolean
  onEdit: (t: TaskRowData) => void
  hideContact?: boolean
  compact?: boolean
  /** The whole description, not only its first lines. */
  full?: boolean
}) {
  const { t, fmtTime, fmtDate, fmtDateTime, fmtRelative } = useCrmT()
  const refresh = useRefreshTasks()
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const done = task.status === 'done'
  const own = task.assignee_id === me
  const canToggle = canEdit || own
  const bucket = done ? null : taskBucket(task.due_at)

  const patch = async (body: Record<string, unknown>, okText: string) => {
    setBusy(true)
    try {
      await axios.patch(`/api/crm/tasks/${task.id}`, body)
      toast.success(okText)
      refresh()
    } catch (e) {
      toast.error(crmErrorText(e, t))
    } finally {
      setBusy(false)
    }
  }
  const snooze = (p: RemindPreset) => {
    const at = remindPresetTime(p)
    patch({ remind_at: at.toISOString() }, t('task_snoozed', { when: fmtDateTime(at) }))
  }
  const remove = async () => {
    setBusy(true)
    try {
      await axios.delete(`/api/crm/tasks/${task.id}`)
      toast.success(t('task_deleted'))
      setConfirm(false)
      refresh()
    } catch (e) {
      toast.error(crmErrorText(e, t))
    } finally {
      setBusy(false)
    }
  }

  const dueText = task.due_at
    ? bucket === 'today' ? t('task_due_today', { time: fmtTime(task.due_at) })
      : bucket === 'overdue' ? `${t('task_overdue')} · ${fmtRelative(task.due_at)}`
        : t('task_due_on', { date: new Date(task.due_at).getFullYear() === new Date().getFullYear() ? fmtDateTime(task.due_at) : fmtDate(task.due_at) })
    : null
  const remindPending = !done && task.remind_at && !task.reminder_sent_at && task.remind_at !== task.due_at

  return (
    <li className={cn('group flex items-start gap-3 px-4 py-3 transition hover:bg-surface-2/60 sm:px-5', compact && 'py-2.5')}>
      <button type="button" role="checkbox" aria-checked={done} disabled={!canToggle || busy}
        aria-label={done ? t('task_reopen') : t('task_mark_done')}
        onClick={() => patch({ status: done ? 'open' : 'done' }, done ? t('task_reopened') : t('task_done_toast'))}
        className={cn('mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition',
          done ? 'border-transparent bg-success text-surface' : 'border-line-strong hover:border-brand-teal',
          !canToggle && 'cursor-not-allowed opacity-50')}>
        {done && <CheckIcon className="h-3.5 w-3.5" aria-hidden="true" />}
      </button>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <button type="button" onClick={() => onEdit(task)} className={cn('min-w-0 text-start text-sm font-medium', done ? 'text-muted line-through' : 'text-ink hover:text-brand-ink')} dir="auto">
            {task.title}
          </button>
          {task.kind === 'reminder' && <Badge tone="violet" size="sm" icon={BellAlertIcon}>{t('kind_reminder')}</Badge>}
          <PriorityBadge priority={task.priority} />
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
          {dueText && (
            <span className={cn('inline-flex items-center gap-1', bucket === 'overdue' && 'font-medium text-danger', bucket === 'today' && 'font-medium text-warning')}>
              <CalendarDaysIcon className="h-3.5 w-3.5" aria-hidden="true" />{dueText}
            </span>
          )}
          {remindPending && (
            <span className="inline-flex items-center gap-1"><BellAlertIcon className="h-3.5 w-3.5" aria-hidden="true" />{t('task_reminder_on', { when: fmtDateTime(task.remind_at) })}</span>
          )}
          {!hideContact && task.contact && (
            <Link href={`/dashboard/crm/contacts/${task.contact.id}`} className="inline-flex min-w-0 items-center gap-1 hover:text-brand-ink">
              <UserIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /><bdi className="truncate">{contactName(task.contact)}</bdi>
            </Link>
          )}
          {!compact && <PersonChip person={task.assignee} former={!!task.assignee_id} me={me} />}
        </div>
        {!compact && task.description && <p className={cn('mt-1.5 text-xs text-body', full ? 'whitespace-pre-wrap' : 'line-clamp-2')} dir="auto">{task.description}</p>}
      </div>
      {(canEdit || own) && (
        <Dropdown label={t('task_actions', { title: task.title })} align="end"
          trigger={<span className="flex h-8 w-8 items-center justify-center rounded-lg text-muted opacity-100 transition hover:bg-surface-3 hover:text-ink sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"><EllipsisHorizontalIcon className="h-5 w-5" aria-hidden="true" /></span>}
          items={[
            ...(canEdit ? [{ label: t('edit'), icon: PencilIcon, onClick: () => onEdit(task) }] : []),
            ...(!done ? [
              { label: `${t('task_snooze')} · ${t('remind_in_1h')}`, icon: ClockIcon, onClick: () => snooze('in_1h'), divider: canEdit },
              { label: `${t('task_snooze')} · ${t('remind_tomorrow')}`, icon: SunIcon, onClick: () => snooze('tomorrow') },
            ] : [{ label: t('task_reopen'), icon: ArrowUturnLeftIcon, onClick: () => patch({ status: 'open' }, t('task_reopened')) }]),
            ...(canEdit ? [{ label: t('task_delete'), icon: TrashIcon, danger: true, divider: true, onClick: () => setConfirm(true) }] : []),
          ]} />
      )}
      <ConfirmDialog destructive open={confirm} onClose={() => setConfirm(false)} onConfirm={remove} loading={busy}
        title={t('task_delete_title')} description={t('task_delete_desc', { title: task.title })} confirmLabel={t('delete')} cancelLabel={t('cancel')} />
    </li>
  )
}
