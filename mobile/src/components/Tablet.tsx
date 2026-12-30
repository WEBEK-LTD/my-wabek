// The frame of a tablet window (lib/layout.tsx): the list at the side and the readable column.
import React from 'react'
import { View } from 'react-native'
import { useI18n, type Key } from '@/i18n'
import { PaneProvider, useLayout, useShared } from '@/lib/layout'
import { LIST_ROUTES, WIDE_ROUTES, type PaneKey } from '@/lib/panes'
import { C } from '@/lib/theme'
import type { IconName } from './Icon'
import { Empty } from './ui'
import Inbox from '@/app/inbox'
import Contacts from '@/app/contacts'
import Tickets from '@/app/tickets/index'
import Orders from '@/app/orders/index'
import Leads from '@/app/leads/index'
import Companies from '@/app/companies/index'
import TeamChat from '@/app/team-chat/index'
import Support from '@/app/support/index'
import Campaigns from '@/app/campaigns/index'
import Team from '@/app/team/index'

const LISTS: Record<PaneKey, { List: React.ComponentType; icon: IconName; text: Key }> = {
  inbox: { List: Inbox, icon: 'chat', text: 'pick_chat' },
  contacts: { List: Contacts, icon: 'users', text: 'pick_contact' },
  tickets: { List: Tickets, icon: 'ticket', text: 'pick_ticket' },
  orders: { List: Orders, icon: 'bag', text: 'pick_order' },
  leads: { List: Leads, icon: 'users', text: 'pick_lead' },
  companies: { List: Companies, icon: 'building', text: 'pick_company' },
  'team-chat': { List: TeamChat, icon: 'chat', text: 'pick_chat' },
  support: { List: Support, icon: 'headset', text: 'pick_ticket' },
  campaigns: { List: Campaigns, icon: 'send', text: 'pick_campaign' },
  team: { List: Team, icon: 'users', text: 'pick_member' },
}

/** Screens drawn on white: what is left and right of the column is white too. */
const WHITE = new Set(['tasks', 'contacts', 'groups/index'])
/** … and the dark admin panel. */
const DARK = new Set(['admin/index'])

export function SidePane({ pane }: { pane: PaneKey }) {
  const { List } = LISTS[pane]
  return (
    <View style={{ width: 384, borderEndWidth: 1, borderEndColor: C.line, backgroundColor: C.bg }}>
      <PaneProvider><List key={pane} /></PaneProvider>
    </View>
  )
}

/** Around every screen. On a phone: nothing. */
export function Frame({ name, children }: { name: string; children: React.ReactElement }) {
  const { t } = useI18n()
  const { tablet } = useLayout()
  const { pane } = useShared()
  if (!tablet) return children
  // The list is at the side already: here is where the chosen row opens.
  if (pane && LIST_ROUTES.has(name)) {
    return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: C.surface2 }}><Empty icon={LISTS[pane].icon} title={t(LISTS[pane].text)} /></View>
  }
  if (WIDE_ROUTES.has(name)) return children
  return (
    <View style={{ flex: 1, alignItems: 'center', backgroundColor: WHITE.has(name) ? C.surface : DARK.has(name) ? C.deep : C.bg }}>
      <View style={{ flex: 1, width: '100%', maxWidth: 820 }}>{children}</View>
    </View>
  )
}
