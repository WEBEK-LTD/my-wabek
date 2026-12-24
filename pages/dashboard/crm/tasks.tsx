import React, { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/router'
import { useQuery } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { CheckCircleIcon, ExclamationTriangleIcon, CalendarDaysIcon, ClockIcon, PlusIcon, LockClosedIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Button, Card, EmptyState, Modal, PageHeader, Select, Skeleton, Tabs, cn } from '@/components/ui'
import { LoadError } from '@/components/analytics/LoadError'
import { Notice } from '@/components/settings/Shared'
import { TaskModal } from '@/components/crm/TaskModal'
import { TaskRow, type TaskRowData } from '@/components/crm/TaskRow'
import { crmErrorText, useCrmAccess, useCrmT, usePeople } from '@/components/crm/shared'
import { compareTasks, taskBucket, type TaskBucket } from '@/lib/crm/core'
import { useT } from '@/lib/i18n-local'
import dict from '@/locales/dashboard/crm/tasks'

type Scope = 'mine' | 'all' | string

const SECTIONS: Array<{ id: TaskBucket; key: 'sec_overdue' | 'sec_today' | 'sec_upcoming' | 'sec_no_date' }> = [
  { id: 'overdue', key: 'sec_overdue' },
  { id: 'today', key: 'sec_today' },
  { id: 'upcoming', key: 'sec_upcoming' },
  { id: 'no_date', key: 'sec_no_date' },
]

export default function TasksPage() {
  const { t, fmtNumber } = useT(dict)
  const { t: tc } = useCrmT()
  const router = useRouter()
  const access = useCrmAccess()
  const { people, me } = usePeople()
  const [scope, setScope] = useState<Scope>('mine')
  const [status, setStatus] = useState<'open' | 'done'>('open')
  const [editing, setEditing] = useState<TaskRowData | null>(null)
  const [creating, setCreating] = useState(false)
  /** Without the right to edit, a task opens to be read, completed or snoozed. */
  const [viewing, setViewing] = useState<string | null>(null)
  const viewed = useQuery<TaskRowData>(['crm-tasks', 'one', viewing], () => axios.get(`/api/crm/tasks/${viewing}`).then(r => r.data.task), { enabled: !!viewing, retry: false })
  // Re-bucket every minute (a task becomes overdue while the page is open).
  const [tick, setTick] = useState(0)
  useEffect(() => { const i = setInterval(() => setTick(x => x + 1), 60_000); return () => clearInterval(i) }, [])

  const { data, isLoading, isError, error, refetch } = useQuery<{ tasks: TaskRowData[]; me: string; can_edit: boolean }>(
    ['crm-tasks', scope, status],
    () => axios.get(`/api/crm/tasks?${new URLSearchParams({ scope, status }).toString()}`).then(r => r.data),
    { retry: false, keepPreviousData: true },
  )
  const tasks = data?.tasks || []
  const myId = data?.me || me
  const canEdit = data?.can_edit ?? access.canEdit

  // ?task=<id> (from a reminder notification) opens the task.
  useEffect(() => {
    const id = router.query.task
    if (typeof id !== 'string' || !id || !(data || isError)) return
    if (canEdit) axios.get(`/api/crm/tasks/${id}`).then(r => setEditing(r.data.task)).catch(e => { toast.error(crmErrorText(e, tc)) })
    else setViewing(id)
    router.replace('/dashboard/crm/tasks', undefined, { shallow: true })
  }, [router.query.task, !!data, isError]) // eslint-disable-line react-hooks/exhaustive-deps

  const groups = useMemo(() => {
    const now = new Date()
    const by: Record<TaskBucket, TaskRowData[]> = { overdue: [], today: [], upcoming: [], no_date: [] }
    for (const task of tasks) by[taskBucket(task.due_at, now)].push(task)
    for (const k of Object.keys(by) as TaskBucket[]) by[k].sort(compareTasks)
    return by
  }, [tasks, tick]) // eslint-disable-line react-hooks/exhaustive-deps

  const open = (x: TaskRowData) => { if (canEdit) setEditing(x); else setViewing(x.id) }
  const count = (n: number) => (n === 1 ? t('one_task') : t('n_tasks', { n: fmtNumber(n) }))
  const isMineScope = scope === 'mine'

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <PageHeader eyebrow={t('eyebrow')} title={t('title')} description={t('desc')}
          actions={canEdit ? <Button icon={PlusIcon} onClick={() => setCreating(true)}>{t('new_task')}</Button> : undefined} />

        {!canEdit && <Notice tone="info" icon={LockClosedIcon}>{tc('view_only')}</Notice>}

        <div className="flex flex-wrap items-center gap-3">
          <Tabs variant="segmented" size="sm" value={scope === 'mine' || scope === 'all' ? scope : 'all'} onChange={id => setScope(id)}
            tabs={[{ id: 'mine', label: t('scope_mine') }, { id: 'all', label: t('scope_all') }]} />
          {scope !== 'mine' && people.length > 1 && (
            <div className="w-48">
              <Select size="sm" aria-label={t('assignee_filter')} value={scope} onChange={e => setScope(e.target.value)}
                options={[{ value: 'all', label: t('everyone') }, ...people.map(p => ({ value: p.id, label: p.id === myId ? tc('me_suffix', { name: p.name }) : p.name }))]} />
            </div>
          )}
          <span className="flex-1" />
          <Tabs variant="pills" size="sm" value={status} onChange={id => setStatus(id as 'open' | 'done')}
            tabs={[{ id: 'open', label: t('status_open') }, { id: 'done', label: t('status_done') }]} />
        </div>

        {status === 'open' && !isLoading && !isError && tasks.length > 0 && (
          <div className="grid grid-cols-3 gap-3">
            {([
              { id: 'overdue', label: t('sum_overdue'), n: groups.overdue.length, icon: ExclamationTriangleIcon, tone: 'text-danger bg-danger-bg' },
              { id: 'today', label: t('sum_today'), n: groups.today.length, icon: ClockIcon, tone: 'text-warning bg-warning-bg' },
              { id: 'upcoming', label: t('sum_upcoming'), n: groups.upcoming.length + groups.no_date.length, icon: CalendarDaysIcon, tone: 'text-chip-ink bg-chip' },
            ]).map(s => (
              <Card key={s.id} padding="sm" className="flex items-center gap-3">
                <span className={cn('hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl sm:flex', s.tone)}><s.icon className="h-5 w-5" aria-hidden="true" /></span>
                <div className="min-w-0">
                  <p className="text-xl font-bold tabular text-ink">{fmtNumber(s.n)}</p>
                  <p className="truncate text-xs text-muted">{s.label}</p>
                </div>
              </Card>
            ))}
          </div>
        )}

        {isLoading ? (
          <Card padding="none" aria-busy="true" aria-label={tc('loading')}>
            {[0, 1, 2, 3, 4].map(i => (
              <div key={i} className="flex items-start gap-3 border-b border-line-soft px-5 py-4 last:border-0">
                <Skeleton className="h-5 w-5 rounded-full" />
                <div className="flex-1 space-y-2"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3 w-1/3" /></div>
              </div>
            ))}
          </Card>
        ) : isError ? (
          <Card><LoadError title={t('load_failed')} description={crmErrorText(error, tc)} onRetry={() => refetch()} /></Card>
        ) : tasks.length === 0 ? (
          <EmptyState variant="card" icon={CheckCircleIcon}
            title={status === 'done' ? t('empty_done_title') : t('empty_title')}
            description={status === 'done' ? t('empty_done_desc') : isMineScope ? t('empty_desc') : t('empty_all_desc')}
            action={status === 'open' && canEdit ? <Button icon={PlusIcon} onClick={() => setCreating(true)}>{t('new_task')}</Button> : undefined} />
        ) : status === 'done' ? (
          <Card padding="none">
            <ul className="divide-y divide-line-soft">
              {tasks.map(task => <TaskRow key={task.id} task={task} me={myId} canEdit={canEdit} onEdit={open} />)}
            </ul>
          </Card>
        ) : (
          <div className="space-y-5">
            {SECTIONS.filter(s => groups[s.id].length).map(s => (
              <section key={s.id} aria-labelledby={`sec-${s.id}`}>
                <h2 id={`sec-${s.id}`} className={cn('mb-2 flex items-center gap-2 text-sm font-semibold', s.id === 'overdue' ? 'text-danger' : 'text-ink')}>
                  {t(s.key)}<span className="rounded-full bg-surface-3 px-2 py-0.5 text-xs font-medium text-muted tabular">{count(groups[s.id].length)}</span>
                </h2>
                <Card padding="none" className={cn(s.id === 'overdue' && 'border-danger/30')}>
                  <ul className="divide-y divide-line-soft">
                    {groups[s.id].map(task => <TaskRow key={task.id} task={task} me={myId} canEdit={canEdit} onEdit={open} />)}
                  </ul>
                </Card>
              </section>
            ))}
          </div>
        )}
      </div>

      <Modal open={!!viewing} onClose={() => setViewing(null)} title={tc('task_view')} icon={CheckCircleIcon} size="md"
        footer={<Button variant="secondary" onClick={() => setViewing(null)}>{tc('close')}</Button>}>
        {viewed.isError ? <LoadError size="sm" title={t('load_failed')} description={crmErrorText(viewed.error, tc)} onRetry={() => viewed.refetch()} />
          : !viewed.data ? <Skeleton lines={3} /> : <ul className="-mx-4 sm:-mx-5"><TaskRow task={viewed.data} me={myId} canEdit={false} full onEdit={() => {}} /></ul>}
      </Modal>
      <TaskModal open={creating || !!editing} task={editing} onClose={() => { setCreating(false); setEditing(null) }} />
    </DashboardLayout>
  )
}
