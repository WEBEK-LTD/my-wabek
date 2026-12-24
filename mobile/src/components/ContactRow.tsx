import React from 'react'
import { Pressable, View } from 'react-native'
import { usePhone } from '@/lib/usePhone'
import { C } from '@/lib/theme'
import { Avatar, Ltr, T } from './ui'
import { Icon } from './Icon'

export interface ContactLike { id: string; name: string | null; phone: string }

/** A saved contact in a list; `action` says what a tap does ("Start chat"). */
export function ContactRow({ contact: c, action, busy, last, onPress }: { contact: ContactLike; action?: string; busy?: boolean; last?: boolean; onPress: () => void }) {
  const { phoneText, who } = usePhone()
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`${who(c.name, c.phone)}${action ? `, ${action}` : ''}`} disabled={busy} onPress={onPress}
      style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 68, paddingHorizontal: 18, paddingVertical: 10, borderBottomWidth: last ? 0 : 1, borderBottomColor: C.lineSoft }, (pressed || busy) && { opacity: 0.6 }]}>
      <Avatar name={who(c.name, c.phone)} size={44} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <T w="semibold" size={15} numberOfLines={1} style={{ alignSelf: 'flex-start', maxWidth: '100%' }}>{who(c.name, c.phone)}</T>
        {c.name ? <Ltr size={12.5} color={C.muted} numberOfLines={1} style={{ alignSelf: 'flex-start' }}>{phoneText(c.phone)}</Ltr> : null}
      </View>
      {action ? <T w="semibold" size={13} color={C.chipInk}>{action}</T> : <Icon name="chevron" size={18} color={C.muted} />}
    </Pressable>
  )
}
