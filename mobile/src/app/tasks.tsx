import React, { useMemo, useState } from 'react'
import { RefreshControl, SectionList, View } from 'react-native'
import { router } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useI18n, type Key } from '@/i18n'
import { useApi, useErrorText } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { compareTasks, crmErrorKey, taskBucket, type Bucket, type CrmTask } from '@/lib/crm'
import { Chips, Empty, ErrorView, IconBtn, Loader, Segmented, T } from '@/components/ui'
import { TabBar, TAB_BAR_SPACE } from '@/components/TabBar'
import { TaskItem } from '@/components/Crm'
import { useFeatures } from '@/lib/features'

type Scope = 'mine' | 'all'
type Status = 'open' | 'done'

const ORDER: { key: Bucket; label: Key }[] = [
  { key: 'overdue', label: 'tasks_overdue' },
  { key: 'today', label: 'tasks_today' },
  { key: 'upcoming', label: 'tasks_upcoming' },
  { key: 'no_date', label: 'tasks_no_date' },
]

export default function Tasks() {
  const { t, fmtNumber } = useI18n()
  const errText = useErrorText()
  const [scope, setScope] = useState<Scope>('mine')
  const [status, setStatus] = useState<Status>('open')
  const { ready, hasFeature } = useFeatures()
  // Known to be locked: nothing to load, nothing to ask for again.
  const locked = ready && !hasFeature('allow_crm_customers')
  const list = useApi<{ tasks: CrmTask[]; me: string; can_edit: boolean }>(locked ? null : '/api/crm/tasks', { query: { scope, status }, pollMs: 60000 })
  const tasks = list.data?.tasks || []
  const me = list.data?.me || ''

  const sections = useMemo(() => {
    if (status === 'done') return tasks.length ? [{ key: 'done', title: '', data: tasks }] : []
    const by: Record<Bucket, CrmTask[]> = { overdue: [], today: [], upcoming: [], no_date: [] }
    for (const x of tasks) by[taskBucket(x.due_at)].push(x)
    return ORDER.filter(o => by[o.key].length).map(o => ({ key: o.key, title: t(o.label), data: by[o.key].sort(compareTasks) }))
  }, [tasks, status, t])
  const overdue = status === 'open' ? tasks.filter(x => taskBucket(x.due_at) === 'overdue').length : 0
  const lockedKey = locked ? 'crm_plan_locked' : list.error ? crmErrorKey(list.error) : null

  return (
    <View style={{ flex: 1, backgroundColor: C.surface }}>
      <SafeAreaView edges={['top']} style={{ paddingHorizontal: 18, paddingTop: 10, gap: 14 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <T w="bold" size={26} style={{ flex: 1 }} accessibilityRole="header">{t('tasks_title')}</T>
          {list.data?.can_edit !== false && !lockedKey ? <IconBtn name="plus" label={t('task_new')} tone="teal" size={42} onPress={() => router.push('/task-new')} /> : null}
        </View>
        <Segmented<Scope> value={scope} onChange={setScope} items={[{ key: 'mine', label: t('tasks_mine') }, { key: 'all', label: t('tasks_everyone') }]} />
      </SafeAreaView>
      <View style={{ marginTop: 12, marginBottom: 6 }}>
        <Chips<Status> value={status} onChange={setStatus}
          items={[{ key: 'open', label: t('tasks_open'), count: status === 'open' ? tasks.length || undefined : undefined }, { key: 'done', label: t('tasks_done') }]} />
      </View>
      {list.loading && !list.data ? (
        <Loader />
      ) : lockedKey === 'crm_plan_locked' || (list.error && !list.data) ? (
        lockedKey === 'crm_plan_locked'
          ? <Empty icon="lock" title={t('crm_plan_locked')} action={{ label: t('crm_see_plans'), onPress: () => router.push('/setup/plans') }} />
          : <ErrorView message={lockedKey ? t(lockedKey) : errText(list.error)} onRetry={list.reload} />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={x => x.id}
          stickySectionHeadersEnabled={false}
          renderSectionHeader={({ section }) => section.title ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 18, paddingTop: 18, paddingBottom: 8 }}>
              <T w="bold" size={13} color={section.key === 'overdue' ? C.danger : C.ink}>{section.title}</T>
              <View style={{ paddingHorizontal: 8, borderRadius: 99, backgroundColor: C.lineSoft }}><T w="semibold" size={11} color={C.muted}>{fmtNumber(section.data.length)}</T></View>
            </View>
          ) : null}
          renderItem={({ item, index, section }) => <TaskItem task={item} me={me} onChanged={list.silentReload} last={index === section.data.length - 1} />}
          refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} tintColor={C.teal} />}
          contentContainerStyle={{ paddingBottom: TAB_BAR_SPACE, flexGrow: 1 }}
          ListEmptyComponent={status === 'done'
            ? <Empty icon="tasks" title={t('tasks_done_empty')} />
            : <Empty icon="tasks" title={t('tasks_empty')} subtitle={t('tasks_empty_sub')} action={list.data?.can_edit !== false ? { label: t('task_new'), onPress: () => router.push('/task-new') } : undefined} />}
        />
      )}
      <TabBar active={locked ? 'contacts' : 'tasks'} badges={{ tasks: overdue }} />
    </View>
  )
}
