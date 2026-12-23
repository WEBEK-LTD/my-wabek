// Groups of the number: role, who can post, inbox on/off, send / members actions.
import { LockClosedIcon, PaperAirplaneIcon, UserGroupIcon, UserPlusIcon } from '@heroicons/react/24/outline'
import { Avatar, Badge, Button, Card, DataTable, EmptyState, Switch } from '@/components/ui'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/channels/groups'
import { groupName, type Group } from './shared'

export function GroupsTable({ groups, loading, canEdit, onToggleInbox, onSend, onMembers, onSync, syncing }: {
  groups: Group[]; loading: boolean; canEdit: boolean
  onToggleInbox: (g: Group, on: boolean) => void; onSend: (g: Group) => void; onMembers: (g: Group) => void
  onSync?: () => void; syncing?: boolean
}) {
  const { t, fmtNumber, fmtRelative } = useT(messages)
  return (
    <Card padding="none">
      <DataTable<Group> rows={groups} loading={loading} rowKey={g => g.id} minWidth={720} caption={t('tab_groups')}
        empty={<EmptyState icon={UserGroupIcon} title={t('no_groups_title')} description={t('no_groups_desc')}
          action={onSync ? <Button variant="secondary" loading={syncing} onClick={onSync}>{t('sync')}</Button> : undefined} />}
        columns={[
          {
            key: 'g', header: t('col_group'), cell: g => (
              <div className="flex min-w-0 items-center gap-3">
                <Avatar name={groupName(g)} size="sm" />
                <div className="min-w-0">
                  <p className="truncate font-medium text-ink" dir="auto">{groupName(g)}</p>
                  {g.description && <p className="max-w-[320px] truncate text-xs text-muted" dir="auto">{g.description}</p>}
                </div>
              </div>
            ),
          },
          { key: 'm', header: t('col_members'), cell: g => <span className="tabular text-[13px] text-body">{fmtNumber(g.size)}</span> },
          { key: 'r', header: t('col_role'), hideBelow: 'md', cell: g => g.is_admin ? <Badge tone="brand" size="sm">{t('admin')}</Badge> : <Badge tone="neutral" size="sm">{t('member')}</Badge> },
          {
            key: 'p', header: t('col_posting'), hideBelow: 'lg', cell: g => g.announce
              ? <Badge tone="warning" size="sm" icon={LockClosedIcon}>{t('admins_only')}</Badge>
              : <span className="text-[13px] text-muted">{t('everyone')}</span>,
          },
          {
            key: 'i', header: t('col_inbox'), cell: g => (
              <Switch size="sm" checked={g.inbox_enabled} disabled={!canEdit} onChange={v => onToggleInbox(g, v)} aria-label={`${t('inbox_on')} — ${groupName(g)}`} />
            ),
          },
          { key: 'a', header: t('col_activity'), hideBelow: '2xl', cell: g => <span className="text-[13px] text-muted">{g.last_message_at ? fmtRelative(g.last_message_at) : t('never')}</span> },
          {
            key: 'x', header: <span className="sr-only">{t('col_actions')}</span>, align: 'end', cell: g => (
              <div className="flex justify-end gap-1.5">
                {canEdit && (!g.announce || g.is_admin) && <Button size="xs" variant="secondary" icon={PaperAirplaneIcon} onClick={() => onSend(g)} className="rtl:[&_svg]:-scale-x-100">{t('act_send')}</Button>}
                {canEdit && <Button size="xs" variant="ghost" icon={UserPlusIcon} onClick={() => onMembers(g)}>{t('act_members')}</Button>}
              </div>
            ),
          },
        ]} />
    </Card>
  )
}
