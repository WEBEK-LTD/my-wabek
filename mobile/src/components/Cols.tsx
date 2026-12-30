import React from 'react'
import { View } from 'react-native'
import { useLayout } from '@/lib/layout'

/** Two columns on a wide window, one under the other everywhere else. */
export function Cols({ children, gap = 0, grow = [1, 1] }: { children: [React.ReactNode, React.ReactNode]; gap?: number; grow?: [number, number] }) {
  const { split } = useLayout()
  if (!split) return <>{children}</>
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap }}>
      {children.map((c, i) => <View key={i} style={{ flex: grow[i], minWidth: 0, gap }}>{c}</View>)}
    </View>
  )
}
