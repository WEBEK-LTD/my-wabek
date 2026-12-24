import { useEffect, useRef } from 'react'
import { AppState } from 'react-native'

const FIRST = 4000, MOST = 60_000

/** While `on`: runs `job` again and again (4 s, 8 s… up to a minute, and at once when the app comes to the front) until it does not throw. */
export function useWhileFailing(on: boolean, job: () => Promise<unknown>): void {
  const ref = useRef(job)
  ref.current = job
  useEffect(() => {
    if (!on) return
    let ended = false, running = false, wait = FIRST
    let timer: ReturnType<typeof setTimeout> | undefined
    const run = async () => {
      if (ended || running) return
      running = true
      clearTimeout(timer)
      try {
        await ref.current()
        ended = true
      } catch {
        if (!ended) timer = setTimeout(run, wait)
        wait = Math.min(MOST, wait * 2)
      } finally {
        running = false
      }
    }
    timer = setTimeout(run, 1000)
    const sub = AppState.addEventListener('change', s => { if (s === 'active') void run() })
    return () => { ended = true; clearTimeout(timer); sub.remove() }
  }, [on])
}
