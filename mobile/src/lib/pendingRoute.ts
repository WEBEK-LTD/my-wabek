// The screen of a tapped notification, kept until it may open: not on the
// start screen, not before sign-in and not while the app is locked.
let route: string | null = null
const seen = new Set<string>()
let version = 0
const listeners = new Set<() => void>()
export const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l) } }
export const routeVersion = () => version

/** A tap on notification `id`. The first tap can be reported twice (on start and by the listener): it counts once. */
export function offerRoute(id: string, to: string | null): void {
  if (id && seen.has(id)) return
  if (id) seen.add(id)
  if (!to) return
  route = to
  version++
  listeners.forEach(l => l())
}

/** Screens before the app itself; they move on by themselves, so nothing is opened over them. */
const ENTRY = ['/', '/welcome', '/onboarding', '/login', '/register', '/verify', '/forgot']

/** The waiting screen, once it may open (and only once). */
export function takeRoute(now: { signedIn: boolean; locked: boolean; pathname: string }): string | null {
  if (!route || !now.signedIn || now.locked || ENTRY.includes(now.pathname)) return null
  const to = route
  route = null
  return to
}
