// Tablets: a rail at the side instead of the bar at the bottom, and in landscape a list with
// what is open next to it. Phones never see any of this (they stay in portrait, app.json).
import React, { createContext, useCallback, useContext, useEffect, useSyncExternalStore } from 'react'
import { useWindowDimensions, type ViewStyle } from 'react-native'
import { router, useFocusEffect, usePathname, type Href } from 'expo-router'
import { paneFor, widths, type PaneKey } from './panes'

export function useLayout() {
  const { width, height } = useWindowDimensions()
  return widths(width, height)
}

/** The two pages before signing in: picture above the words; next to them in landscape. */
export function useIntroLayout(): { box: ViewStyle; demo?: ViewStyle; text?: ViewStyle } {
  const { tablet, split } = useLayout()
  if (split) return { box: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 56 }, demo: { width: 440 }, text: { flex: 0, flexBasis: 'auto', width: 460 } }
  return { box: tablet ? { flex: 1, width: '100%', maxWidth: 520, alignSelf: 'center', justifyContent: 'center' } : { flex: 1 }, text: tablet ? { flex: 0, flexBasis: 'auto' } : undefined }
}

// ── What the root layout knows and the screens tell it ───────────────────────

interface Shared { badges: Record<string, number>; pane: PaneKey | null; detail: boolean }
let shared: Shared = { badges: {}, pane: null, detail: false }
const listeners = new Set<() => void>()
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f) } }
export const useShared = () => useSyncExternalStore(subscribe, () => shared, () => shared)

/** The counts a tab screen knows; the others keep theirs. */
export function shareBadges(b: Record<string, number>) {
  if (Object.entries(b).every(([k, v]) => shared.badges[k] === v)) return
  shared = { ...shared, badges: { ...shared.badges, ...b } }
  listeners.forEach(f => f())
}

/** The list beside the current screen (root layout only). */
export function usePane(split: boolean): PaneKey | null {
  const path = usePathname()
  const pane = split ? paneFor(path, shared.pane) : null
  const detail = !!pane && path !== `/${pane}`
  useEffect(() => {
    if (shared.pane === pane && shared.detail === detail) return
    shared = { ...shared, pane, detail }
    listeners.forEach(f => f())
  }, [pane, detail])
  return pane
}

/** Opens a row of a list. Beside an open one it takes its place, so "back" does not walk through every row tapped. */
export function openRow(href: Href) {
  if (shared.pane && shared.detail) router.replace(href)
  else router.push(href)
}

/** True for the row whose screen is open beside the list. */
export function useIsOpen(path: string): boolean {
  const now = usePathname(), { pane } = useShared()
  return !!pane && now === path
}

// ── Focus ────────────────────────────────────────────────────────────────────

const InPane = createContext(false)
export const PaneProvider = ({ children }: { children: React.ReactNode }) => <InPane.Provider value>{children}</InPane.Provider>

/** useFocusEffect that also works in the list at the side: it is no screen of its own and in front as long as it is shown. */
export function useScreenFocus(effect: () => void | (() => void)) {
  const pane = useContext(InPane)
  useFocusEffect(useCallback(() => (pane ? undefined : effect()), [pane, effect]))
  useEffect(() => (pane ? effect() : undefined), [pane, effect])
}
