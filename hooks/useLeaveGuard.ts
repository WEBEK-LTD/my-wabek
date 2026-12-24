import { useEffect } from 'react'
import { useRouter } from 'next/router'

/** Leaving with changes that are not saved (closing the tab, or going to another page of the app) asks first. */
export function useLeaveGuard(dirty: boolean, question: string) {
  const { events } = useRouter()
  useEffect(() => {
    if (!dirty) return
    const unload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    const route = () => {
      if (window.confirm(question)) return
      events.emit('routeChangeError')
      throw 'Unsaved changes' // stops the navigation
    }
    window.addEventListener('beforeunload', unload)
    events.on('routeChangeStart', route)
    return () => { window.removeEventListener('beforeunload', unload); events.off('routeChangeStart', route) }
  }, [dirty, events, question])
}
