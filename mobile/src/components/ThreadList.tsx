// The list of an open chat: starts at the newest message and stays there while
// the person is at the end; anyone reading further up is not moved, neither by
// new messages nor by older ones put on top.
import React, { useEffect, useRef, useState } from 'react'
import { FlatList, Platform, Pressable, View, type FlatListProps, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native'
import { useI18n } from '@/i18n'
import { C, shadow } from '@/lib/theme'
import { Icon } from './Icon'
import { T } from './ui'

const NEAR = 80
const web = Platform.OS === 'web'

export function ThreadList<M extends { id: string; local?: string }>({ data, hasMore, loadingOlder, onOlder, ...rest }: Omit<FlatListProps<M>, 'data' | 'keyExtractor'> & {
  data: M[]; hasMore: boolean; loadingOlder: boolean; onOlder: () => void
}) {
  const { t } = useI18n()
  const ref = useRef<FlatList<M>>(null)
  const atEnd = useRef(true)
  const [away, setAway] = useState(false)
  // Only the person's own scrolling leaves the end; the list also reports the moves it makes itself while rows are measured.
  const byHand = useRef(false)
  useEffect(() => {
    if (!web) return
    const hand = () => { byHand.current = true }
    window.addEventListener('wheel', hand, { passive: true })
    window.addEventListener('touchmove', hand, { passive: true })
    return () => { window.removeEventListener('wheel', hand); window.removeEventListener('touchmove', hand) }
  }, [])
  const pos = useRef({ y: 0, height: 0 })
  const first = data[0]?.id
  /** Browser build only: until when growth means older rows on top (they are measured in steps). */
  const older = useRef({ first, until: 0 })

  // The scroll view's own end: the list's scrollToEnd guesses it from the rows measured so far.
  const toEnd = (animated = false) => ref.current?.getScrollResponder()?.scrollToEnd({ animated })
  const setEnd = (v: boolean) => { if (atEnd.current !== v) { atEnd.current = v; setAway(!v) } }

  /** Asked for: my own message, or the button. The way there does not count as scrolling up. */
  const goToEnd = () => { byHand.current = false; setEnd(true); toEnd(true) }

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent
    pos.current.y = contentOffset.y
    if (contentOffset.y + layoutMeasurement.height >= contentSize.height - NEAR) setEnd(true)
    else if (byHand.current) setEnd(false)
  }
  const onSize = (_w: number, height: number) => {
    const grown = height - pos.current.height
    pos.current.height = height
    if (older.current.first !== first) older.current = { first, until: Date.now() + 1000 }
    if (atEnd.current) toEnd()
    // The browser build has no maintainVisibleContentPosition: older rows on top push the rest down.
    else if (web && Date.now() < older.current.until && grown > 0) {
      pos.current.y += grown
      ref.current?.scrollToOffset({ offset: pos.current.y, animated: false })
    }
  }

  // My own message always comes into view.
  const own = [...data].reverse().find(m => m.local === 'sending')?.id
  useEffect(() => { if (own) goToEnd() }, [own]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <View style={{ flex: 1 }}>
      <FlatList
        {...rest}
        ref={ref}
        data={data}
        keyExtractor={m => m.id}
        maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
        scrollEventThrottle={32}
        onScroll={onScroll}
        onScrollBeginDrag={() => { byHand.current = true }}
        onMomentumScrollEnd={() => { byHand.current = web }}
        onContentSizeChange={onSize}
        onLayout={() => { if (atEnd.current) toEnd() }}
        ListHeaderComponent={hasMore ? (
          <Pressable accessibilityRole="button" accessibilityState={{ busy: loadingOlder }} disabled={loadingOlder} onPress={onOlder} style={{ alignSelf: 'center', padding: 10, opacity: loadingOlder ? 0.5 : 1 }}>
            <T w="semibold" size={12.5} color={C.chipInk}>{t(loadingOlder ? 'loading' : 'load_earlier')}</T>
          </Pressable>
        ) : undefined}
      />
      {away ? (
        <Pressable accessibilityRole="button" accessibilityLabel={t('to_newest')} hitSlop={8} onPress={goToEnd}
          style={[{ position: 'absolute', end: 14, bottom: 12, width: 42, height: 42, borderRadius: 21, backgroundColor: C.surface, borderWidth: 1, borderColor: C.line, alignItems: 'center', justifyContent: 'center' }, shadow.card]}>
          <Icon name="arrowDown" size={18} color={C.chipInk} />
        </Pressable>
      ) : null}
    </View>
  )
}
