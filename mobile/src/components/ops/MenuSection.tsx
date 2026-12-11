// Account menu section: a title and a card of rows; rows with `show: false` are left out,
// and the whole section is hidden when nothing is left (plan or team role doesn't allow it).
import React from 'react'
import { C } from '@/lib/theme'
import type { IconName } from '../Icon'
import { Card, ListRow, SectionTitle } from '../ui'

export type MenuTone = 'teal' | 'blue' | 'violet' | 'warning' | 'success' | 'pink' | 'danger'
export interface MenuItem { key: string; show?: boolean; icon: IconName; tone?: MenuTone; title: string; subtitle?: string; value?: string; onPress?: () => void; right?: React.ReactNode }

const TONES: Record<MenuTone, [string, string]> = {
  teal: [C.chip, C.chipInk], blue: [C.blueBg, C.blue], violet: [C.violetBg, C.violet], warning: [C.warningBg, C.warning],
  success: [C.successBg, C.success], pink: [C.pinkBg, C.pink], danger: [C.dangerBg, C.danger],
}

export function visibleItems(items: MenuItem[]): MenuItem[] {
  return items.filter(i => i.show !== false)
}

export function MenuSection({ title, items }: { title: string; items: MenuItem[] }) {
  const list = visibleItems(items)
  if (!list.length) return null
  return (
    <>
      <SectionTitle>{title}</SectionTitle>
      <Card padded={false} style={{ overflow: 'hidden' }}>
        {list.map((i, n) => {
          const [bg, fg] = TONES[i.tone || 'teal']
          return <ListRow key={i.key} icon={i.icon} iconBg={bg} iconColor={fg} title={i.title} subtitle={i.subtitle} value={i.value} right={i.right} onPress={i.onPress} last={n === list.length - 1} />
        })}
      </Card>
    </>
  )
}
