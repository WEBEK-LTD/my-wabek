// CRM building blocks for the app: option sheets, "Remind me", task rows.
import React from 'react'
import { ActionSheetIOS, Alert, Platform, Pressable, View } from 'react-native'
import { router } from 'expo-router'
import { useI18n, type Key } from '@/i18n'
import { api } from '@/lib/api'
import { createReminder, presetTime, taskBucket, type CrmTask, type Preset } from '@/lib/crm'
import { useErrorText } from '@/lib/useApi'
import { C } from '@/lib/theme'
import { Icon } from './Icon'
import { Badge, T, useToast } from './ui'

export interface SheetItem { label: string; run: () => void; destructive?: boolean }

/** Native option sheet (iOS action sheet, Android dialog). */
export function showOptions(title: string, items: SheetItem[], cancel: string, message?: string) {
  if (Platform.OS === 'ios') {
    const destructive = items.map((x, i) => (x.destructive ? i : -1)).filter(i => i >= 0)
    ActionSheetIOS.showActionSheetWithOptions(
      { options: [...items.map(i => i.label), cancel], cancelButtonIndex: items.length, destructiveButtonIndex: destructive, title, message },
      i => items[i]?.run(),
    )
  } else {
    Alert.alert(title, message, [...items.map(i => ({ text: i.label, onPress: i.run, style: i.destructive ? ('destructive' as const) : undefined })), { text: cancel, style: 'cancel' as const }])
  }
}

/** "Remind me" quick picks for a customer. Returns a function that opens the sheet. */
export function useRemindMe() {
  const { t, fmtDate } = useI18n()
  const toast = useToast()
  const errText = useErrorText()
  return (p: { contactId: string; contactName: string; conversationId?: string | null; onDone?: () => void }) => {
    const set = async (preset: Preset) => {
      const at = presetTime(preset)
      try {
        await createReminder({ at, title: t('remind_title_default', { name: p.contactName }), contactId: p.contactId, conversationId: p.conversationId })
        toast(`${t('remind_set')} · ${fmtDate(at, { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`)
        p.onDone?.()
      } catch (e) {
        toast(errText(e), 'error')
      }
    }
    showOptions(t('remind_me'), [
      { label: t('remind_in_1h'), run: () => void set('in_1h') },
      { label: t('remind_tomorrow'), run: () => void set('tomorrow') },
      { label: t('remind_in_3_days'), run: () => void set('in_3_days') },
      { label: t('due_next_week'), run: () => void set('next_week') },
    ], t('cancel'), t('remind_sub'))
  }
}

const PRIO_TONE: Record<string, 'neutral' | 'warning' | 'danger' | 'brand'> = { low: 'neutral', normal: 'brand', high: 'warning', urgent: 'danger' }

/** One task: checkbox, title, due, customer. Tap = options. */
export function TaskItem({ task, me, onChanged, last, hideContact }: { task: CrmTask; me: string; onChanged: () => void; last?: boolean; hideContact?: boolean }) {
  const { t, fmtDate, fmtTime, fmtRelative } = useI18n()
  const toast = useToast()
  const errText = useErrorText()
  const done = task.status === 'done'
  const bucket = done ? null : taskBucket(task.due_at)

  const patch = async (body: Record<string, unknown>, ok: Key) => {
    try { await api(`/api/crm/tasks/${task.id}`, { method: 'PATCH', body }); toast(t(ok)); onChanged() } catch (e) { toast(errText(e), 'error') }
  }
  const remove = () => Alert.alert(t('task_delete'), t('task_delete_confirm'), [
    { text: t('cancel'), style: 'cancel' },
    { text: t('delete'), style: 'destructive', onPress: async () => { try { await api(`/api/crm/tasks/${task.id}`, { method: 'DELETE' }); toast(t('task_deleted')); onChanged() } catch (e) { toast(errText(e), 'error') } } },
  ])
  const options = () => showOptions(task.title, [
    done ? { label: t('task_reopen'), run: () => void patch({ status: 'open' }, 'task_reopened') } : { label: t('task_mark_done'), run: () => void patch({ status: 'done' }, 'task_completed') },
    ...(!done ? [
      { label: t('task_snooze_1h'), run: () => void patch({ remind_at: presetTime('in_1h').toISOString() }, 'task_snoozed') },
      { label: t('task_snooze_tomorrow'), run: () => void patch({ remind_at: presetTime('tomorrow').toISOString() }, 'task_snoozed') },
    ] : []),
    ...(task.contact ? [{ label: t('task_open_customer'), run: () => router.push(`/contact/${task.contact!.id}`) }] : []),
    { label: t('task_delete'), run: remove, destructive: true },
  ], t('cancel'))

  const due = task.due_at
    ? bucket === 'overdue' ? t('task_overdue_since', { when: fmtRelative(task.due_at) })
      : bucket === 'today' ? t('task_due_today_at', { time: fmtTime(task.due_at) })
        : fmtDate(task.due_at, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : null

  return (
    <Pressable accessibilityRole="button" accessibilityLabel={task.title} accessibilityHint={t('task_options')} onPress={options}
      style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 13, paddingHorizontal: 14, borderBottomWidth: last ? 0 : 1, borderBottomColor: C.lineSoft }, pressed && { backgroundColor: C.surface2 }]}>
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: done }} accessibilityLabel={done ? t('task_reopen') : t('task_mark_done')} hitSlop={10}
        onPress={() => void patch({ status: done ? 'open' : 'done' }, done ? 'task_reopened' : 'task_completed')}
        style={{ marginTop: 1, width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: done ? C.successDot : C.lineStrong, backgroundColor: done ? C.successDot : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
        {done ? <Icon name="check" size={14} color="#FFFFFF" stroke={3} /> : null}
      </Pressable>
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <T w="semibold" size={14.5} color={done ? C.muted : C.ink} style={done ? { textDecorationLine: 'line-through' } : undefined} numberOfLines={2}>{task.title}</T>
          {task.kind === 'reminder' ? <Badge label={t('task_reminder')} tone="violet" /> : null}
          {task.priority !== 'normal' ? <Badge label={t(`prio_${task.priority}` as Key)} tone={PRIO_TONE[task.priority]} /> : null}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {due ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Icon name="clock" size={13} color={bucket === 'overdue' ? C.danger : bucket === 'today' ? C.warning : C.muted} />
              <T size={12} w={bucket === 'overdue' || bucket === 'today' ? 'semibold' : 'regular'} color={bucket === 'overdue' ? C.danger : bucket === 'today' ? C.warning : C.muted}>{due}</T>
            </View>
          ) : null}
          {!hideContact && task.contact ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '60%' }}>
              <Icon name="user" size={13} color={C.chipInk} />
              <T size={12} color={C.chipInk} numberOfLines={1}>{task.contact.name || `+${task.contact.phone}`}</T>
            </View>
          ) : null}
          {task.assignee && task.assignee.id !== me ? <T size={12} color={C.muted} numberOfLines={1}>· {task.assignee.name}</T> : null}
        </View>
      </View>
    </Pressable>
  )
}
