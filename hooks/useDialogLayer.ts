import { useEffect, useLayoutEffect, useState } from 'react'

const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect
const stack: object[] = []
const watchers = new Set<() => void>()
const notify = () => watchers.forEach(f => f())
/** React 18 only writes this attribute when it gets a text; its types already describe React 19 (true/false). */
const INERT = { inert: '' as unknown as true }

/**
 * Props for a Headless UI `<Dialog>` that may have another dialog opened over it.
 *
 * Headless UI only knows that a dialog lies over another one when it is rendered inside it.
 * A confirmation rendered next to a dialog counted as "outside" of it: pressing its button
 * closed the dialog behind first (so the action ran without its data), Esc closed the wrong
 * one, and the keyboard focus was pulled back behind the confirmation. With these props a
 * covered dialog stays visible but does not react until it is on top again, and a dialog
 * that is closing no longer takes a second click.
 */
export function useDialogLayer(open: boolean): { open?: boolean; static?: boolean; inert?: boolean } {
  const [me] = useState(() => ({}))
  const [covered, setCovered] = useState(false)
  useIsoLayoutEffect(() => {
    if (!open) return
    const opener = document.activeElement
    const update = () => setCovered(stack[stack.length - 1] !== me)
    stack.push(me)
    watchers.add(update)
    notify()
    return () => {
      stack.splice(stack.indexOf(me), 1)
      watchers.delete(update)
      setCovered(false)
      notify()
      // Headless UI gives the focus back itself, but loses track of a dialog that was covered in between.
      setTimeout(() => {
        if (document.activeElement === document.body && opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
      }, 300)
    }
  }, [open, me])
  if (!open) return INERT
  return covered ? { open: false, static: true, ...INERT } : {}
}
