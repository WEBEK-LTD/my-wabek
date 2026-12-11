// Agency mode (#105): workspace switcher in the dashboard top bar. Renders
// nothing unless the signed-in owner has linked client workspaces (or is
// working in one), so every other account sees no change.
import { useState } from 'react'
import { useQuery } from 'react-query'
import axios from 'axios'
import { ArrowUturnLeftIcon, BuildingOffice2Icon, ChevronDownIcon, HomeIcon, Cog6ToothIcon } from '@heroicons/react/24/outline'
import { Dropdown } from '@/components/ui'
import { cn } from '@/components/ui/utils'
import { useT } from '@/lib/i18n-local'
import messages from '@/locales/dashboard/governance/workspaces'

interface Person { id: string; name: string; email: string }
interface State { member?: boolean; home: Person; current: string; clients: { status: string; label: string | null; client: Person | null }[] }

/** Switches the session (null = own workspace) and reloads the dashboard. */
export async function switchWorkspace(id: string | null): Promise<void> {
  await axios.post('/api/governance/workspaces/switch', { workspace_id: id })
  try { sessionStorage.removeItem('wabek-ws-switcher') } catch { /* private mode */ }
  window.location.href = '/dashboard'
}

export function WorkspaceSwitcher() {
  const { t } = useT(messages)
  const [busy, setBusy] = useState(false)
  const q = useQuery<State>('gov-ws-switcher', () => axios.get('/api/governance/workspaces').then(r => r.data), { staleTime: 5 * 60_000, retry: false, refetchOnWindowFocus: false })
  const d = q.data
  if (!d || d.member || !d.home) return null
  const clients = d.clients.filter(c => c.status === 'active' && c.client)
  const inClient = d.current !== d.home.id
  if (!inClient && clients.length === 0) return null
  const currentName = inClient ? (clients.find(c => c.client!.id === d.current)?.label || clients.find(c => c.client!.id === d.current)?.client?.name || t('sw_in_client')) : t('sw_own')
  const go = async (id: string | null) => {
    if (busy) return
    setBusy(true)
    try { await switchWorkspace(id) } catch { setBusy(false) }
  }
  return (
    <Dropdown
      label={t('sw_label')}
      width="w-72"
      triggerClassName={cn('h-9 max-w-[11rem] rounded-full border px-2.5 sm:px-3 text-sm font-medium sm:max-w-[16rem]',
        inClient ? 'border-transparent bg-violet-bg text-violet' : 'border-line bg-surface text-ink hover:bg-surface-2')}
      trigger={<>
        {inClient ? <BuildingOffice2Icon className="h-4 w-4 shrink-0" aria-hidden="true" /> : <HomeIcon className="h-4 w-4 shrink-0" aria-hidden="true" />}
        <span className={cn('truncate', !inClient && 'hidden sm:inline')}>{busy ? t('sw_switching') : currentName}</span>
        <ChevronDownIcon className="h-4 w-4 shrink-0 opacity-70" aria-hidden="true" />
      </>}
      header={<p className="text-xs font-semibold uppercase tracking-wide text-muted">{t('sw_label')}</p>}
      items={[
        inClient
          ? { label: t('sw_back'), icon: ArrowUturnLeftIcon, onClick: () => void go(null), hint: d.home.name }
          : { label: t('sw_own'), icon: HomeIcon, selected: true, hint: d.home.name },
        ...clients.map((c, i) => ({
          label: c.label || c.client!.name, icon: BuildingOffice2Icon, selected: c.client!.id === d.current, divider: i === 0,
          onClick: c.client!.id === d.current ? undefined : () => void go(c.client!.id),
        })),
        ...(!inClient ? [{ label: t('sw_manage'), icon: Cog6ToothIcon, href: '/dashboard/workspaces', divider: true }] : []),
      ]}
    />
  )
}
