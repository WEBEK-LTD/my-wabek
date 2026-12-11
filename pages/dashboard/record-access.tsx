// Governance → Record access (#99): who sees which CRM records.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from 'react-query'
import axios from 'axios'
import toast from 'react-hot-toast'
import { EyeSlashIcon, PencilSquareIcon, PlusIcon, TrashIcon, UserGroupIcon, UsersIcon, InformationCircleIcon } from '@heroicons/react/24/outline'
import DashboardLayout from '@/components/layout/DashboardLayout'
import { Avatar, Badge, Button, Card, CardHeader, Checkbox, ConfirmDialog, EmptyState, Field, Input, Modal, PageHeader, Select, Skeleton, Switch } from '@/components/ui'
import { CrmErrorState } from '@/components/crm-support/StateViews'
import { RoleBadge, useGovError } from '@/components/governance/shared'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/governance/record-access'
import common from '@/locales/dashboard/governance/common'

type Scope = 'all' | 'team' | 'own'
interface Member { id: string; name: string; email: string; role: string; scope: Scope | null }
interface Team { id: string; name: string; lead_id: string | null; member_ids: string[] }
interface Data { settings: { record_scopes_enabled: boolean; default_scope_agent: Scope; default_scope_viewer: Scope }; members: Member[]; teams: Team[] }

const SCOPES: Scope[] = ['all', 'team', 'own']

export default function RecordAccessPage() {
  const { t, fmtNumber } = useT(messages)
  const { t: tc } = useT(common)
  const govError = useGovError()
  const qc = useQueryClient()
  const q = useQuery<Data>('gov-record-access', () => axios.get('/api/governance/record-access').then(r => r.data), { retry: false })
  const [editing, setEditing] = useState<Team | 'new' | null>(null)
  const [deleting, setDeleting] = useState<Team | null>(null)
  const refresh = () => qc.invalidateQueries('gov-record-access')

  const saveSettings = useMutation((patch: Partial<Data['settings']>) => axios.put('/api/governance/record-access', patch), {
    onSuccess: () => { toast.success(t('saved_toast')); refresh() },
    onError: (e: unknown) => void toast.error(govError(e)),
  })
  const saveMember = useMutation((p: { member_id: string; scope: Scope | null }) => axios.put('/api/governance/record-access/member', p), {
    onSuccess: () => { toast.success(t('saved_toast')); refresh() },
    onError: (e: unknown) => void toast.error(govError(e)),
  })
  const delTeam = useMutation((id: string) => axios.delete(`/api/governance/record-access/teams/${id}`), {
    onSuccess: () => { setDeleting(null); refresh() },
    onError: (e: unknown) => void toast.error(govError(e)),
  })

  const d = q.data
  const scopeOptions = SCOPES.map(s => ({ value: s, label: tc(`scope_${s}`) }))
  const byId = new Map((d?.members || []).map(m => [m.id, m]))

  return (
    <DashboardLayout title={t('page_title')}>
      <div className="flex flex-col gap-6">
        <PageHeader eyebrow={tc('eyebrow')} title={t('title')} description={t('description')} />
        {q.isError ? (
          <Card><CrmErrorState error={q.error} onRetry={() => q.refetch()} /></Card>
        ) : q.isLoading || !d ? (
          <Card><Skeleton lines={6} /></Card>
        ) : (
          <>
            <Card>
              <Switch checked={d.settings.record_scopes_enabled} disabled={saveSettings.isLoading}
                onChange={v => saveSettings.mutate({ record_scopes_enabled: v })} label={t('switch_label')} description={t('switch_desc')} />
              <div className="mt-5 border-t border-line-soft pt-5">
                <h3 className="text-sm font-semibold text-ink">{t('defaults_title')}</h3>
                <p className="mt-1 text-sm text-muted">{t('defaults_desc')}</p>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <Field label={t('default_agent')} hint={tc(`scope_${d.settings.default_scope_agent}_d` as 'scope_all_d')}>
                    <Select value={d.settings.default_scope_agent} options={scopeOptions} disabled={!d.settings.record_scopes_enabled || saveSettings.isLoading}
                      onChange={e => saveSettings.mutate({ default_scope_agent: e.target.value as Scope })} />
                  </Field>
                  <Field label={t('default_viewer')} hint={tc(`scope_${d.settings.default_scope_viewer}_d` as 'scope_all_d')}>
                    <Select value={d.settings.default_scope_viewer} options={scopeOptions} disabled={!d.settings.record_scopes_enabled || saveSettings.isLoading}
                      onChange={e => saveSettings.mutate({ default_scope_viewer: e.target.value as Scope })} />
                  </Field>
                </div>
              </div>
            </Card>

            <Card padding="none">
              <div className="px-5 pt-5 sm:px-6"><CardHeader title={t('members_title')} subtitle={t('members_desc')} icon={UsersIcon} /></div>
              {d.members.length === 0 ? (
                <EmptyState size="sm" icon={UsersIcon} title={t('no_members_title')} description={t('no_members_desc')}
                  action={<Button size="sm" variant="secondary" href="/dashboard/team">{t('invite_team')}</Button>} />
              ) : (
                <ul className="mt-4 divide-y divide-line-soft border-t border-line-soft">
                  {d.members.map(m => {
                    const roleDefault = m.role === 'viewer' ? d.settings.default_scope_viewer : d.settings.default_scope_agent
                    return (
                      <li key={m.id} className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-center sm:px-6">
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          <Avatar name={m.name} size="sm" />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-ink">{m.name}</p>
                            <p className="truncate text-xs text-muted" dir="ltr">{m.email}</p>
                          </div>
                          <RoleBadge role={m.role} />
                        </div>
                        <div className="w-full sm:w-64">
                          {m.role === 'admin' ? (
                            <p className="text-sm text-muted">{t('admin_all')}</p>
                          ) : (
                            <Select size="sm" aria-label={m.name} value={m.scope || ''} disabled={!d.settings.record_scopes_enabled || saveMember.isLoading}
                              onChange={e => saveMember.mutate({ member_id: m.id, scope: (e.target.value || null) as Scope | null })}>
                              <option value="">{t('use_default', { scope: tc(`scope_${roleDefault}`) })}</option>
                              {scopeOptions.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                            </Select>
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </Card>

            <Card padding="none">
              <div className="px-5 pt-5 sm:px-6">
                <CardHeader title={t('teams_title')} subtitle={t('teams_desc')} icon={UserGroupIcon}
                  action={d.members.length > 0 ? <Button size="sm" icon={PlusIcon} onClick={() => setEditing('new')}>{t('new_team')}</Button> : undefined} />
              </div>
              {d.teams.length === 0 ? (
                <EmptyState size="sm" icon={UserGroupIcon} title={t('no_teams_title')} description={t('no_teams_desc')} />
              ) : (
                <ul className="mt-4 divide-y divide-line-soft border-t border-line-soft">
                  {d.teams.map(team => (
                    <li key={team.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:px-6">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-ink">{team.name}</p>
                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                          {team.lead_id && byId.get(team.lead_id) && <Badge size="sm" tone="brand">{t('lead_badge')}: {byId.get(team.lead_id)!.name}</Badge>}
                          {team.member_ids.map(id => byId.get(id)).filter(Boolean).slice(0, 8).map(m => <Badge key={m!.id} size="sm">{m!.name}</Badge>)}
                          {team.member_ids.length > 8 && <Badge size="sm">+{fmtNumber(team.member_ids.length - 8)}</Badge>}
                          {team.member_ids.length === 0 && !team.lead_id && <span className="text-xs text-muted">{t('members_count', { n: fmtNumber(0) })}</span>}
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <Button size="sm" variant="secondary" icon={PencilSquareIcon} onClick={() => setEditing(team)}>{tc('edit')}</Button>
                        <Button size="sm" variant="ghost" icon={TrashIcon} onClick={() => setDeleting(team)} aria-label={tc('delete')} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card variant="muted">
              <div className="flex gap-3">
                <InformationCircleIcon className="mt-0.5 h-5 w-5 shrink-0 text-muted" aria-hidden="true" />
                <div>
                  <p className="text-sm font-semibold text-ink">{t('applies_title')}</p>
                  <p className="mt-1 text-sm text-body">{t('applies_desc')}</p>
                </div>
              </div>
            </Card>
          </>
        )}
      </div>
      {editing && d && <TeamModal team={editing === 'new' ? null : editing} members={d.members} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); refresh() }} />}
      <ConfirmDialog open={!!deleting} onClose={() => setDeleting(null)} onConfirm={() => { if (deleting) delTeam.mutate(deleting.id) }}
        title={t('delete_team_title')} description={t('delete_team_desc')} confirmLabel={tc('delete')} cancelLabel={tc('cancel')} destructive loading={delTeam.isLoading} />
    </DashboardLayout>
  )
}

function TeamModal({ team, members, onClose, onSaved }: { team: Team | null; members: Member[]; onClose: () => void; onSaved: () => void }) {
  const { t } = useT(messages)
  const { t: tc } = useT(common)
  const govError = useGovError()
  const [name, setName] = useState(team?.name || '')
  const [lead, setLead] = useState(team?.lead_id || '')
  const [ids, setIds] = useState<string[]>(team?.member_ids || [])
  const [err, setErr] = useState<string | null>(null)
  const save = useMutation(() => {
    const body = { name: name.trim(), lead_id: lead || null, member_ids: ids }
    return team ? axios.put(`/api/governance/record-access/teams/${team.id}`, body) : axios.post('/api/governance/record-access/teams', body)
  }, { onSuccess: onSaved, onError: (e: unknown) => void toast.error(govError(e)) })
  const submit = () => { if (!name.trim()) { setErr(t('invalid_name')); return } save.mutate() }
  return (
    <Modal open onClose={onClose} title={team ? t('edit_team') : t('new_team')} icon={team ? EyeSlashIcon : UserGroupIcon} size="md"
      footer={<><Button variant="secondary" onClick={onClose}>{tc('cancel')}</Button><Button loading={save.isLoading} onClick={submit}>{tc('save')}</Button></>}>
      <div className="flex flex-col gap-4">
        <Field label={t('team_name')} error={err || undefined}>
          <Input value={name} maxLength={80} placeholder={t('team_name_ph')} onChange={e => { setName(e.target.value); setErr(null) }} />
        </Field>
        <Field label={t('team_lead')}>
          <Select value={lead} onChange={e => setLead(e.target.value)}>
            <option value="">{t('no_lead')}</option>
            {members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
          </Select>
        </Field>
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-ink">{t('team_members')}</legend>
          <div className="grid max-h-64 gap-2 overflow-y-auto sm:grid-cols-2">
            {members.map(m => (
              <Checkbox key={m.id} label={m.name} description={m.email} checked={ids.includes(m.id)}
                onChange={e => setIds(prev => e.target.checked ? [...prev, m.id] : prev.filter(x => x !== m.id))} />
            ))}
          </div>
        </fieldset>
      </div>
    </Modal>
  )
}
