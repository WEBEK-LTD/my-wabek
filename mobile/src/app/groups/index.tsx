// WhatsApp groups and WhatsApp Channels from the CRM hub (the inbox shows the same lists as chips).
import React, { useState } from 'react'
import { View } from 'react-native'
import { useInboxT } from '@/i18n/inbox'
import { useFeatures } from '@/lib/features'
import { ApiError } from '@/lib/api'
import { Screen, Segmented, TopBar } from '@/components/ui'
import { GateView } from '@/components/CrmKit'
import { GroupsList, NewslettersList } from '@/components/inbox/Groups'

export default function Groups() {
  const ti = useInboxT()
  const { can, ready } = useFeatures()
  const groups = !ready || can({ feature: 'allow_wa_groups', perm: 'channels' })
  const channels = !ready || can({ feature: 'allow_wa_newsletters', perm: 'channels' })
  const [tab, setTab] = useState<'groups' | 'channels'>(groups ? 'groups' : 'channels')
  const shown = tab === 'groups' && !groups ? 'channels' : tab === 'channels' && !channels ? 'groups' : tab
  return (
    <Screen bg="#FFFFFF">
      <TopBar title={ti('ib_groups_title')} />
      {!groups && !channels ? (
        <GateView error={new ApiError(403, 'plan', { code: can({ feature: ['allow_wa_groups', 'allow_wa_newsletters'] }) ? 'member_forbidden' : 'plan_feature' })} area={ti('ib_groups_title')} />
      ) : (
        <>
          {groups && channels ? (
            <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
              <Segmented items={[{ key: 'groups', label: ti('ib_groups') }, { key: 'channels', label: ti('ib_wa_channels') }]} value={shown} onChange={setTab} />
            </View>
          ) : null}
          {shown === 'groups' ? <GroupsList /> : <NewslettersList />}
        </>
      )}
    </Screen>
  )
}
