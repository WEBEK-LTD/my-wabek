import { useEffect, useRef, useState } from 'react'

const EVERY_MS = 3000
const FOR_MS = 60_000

/**
 * Back from a checkout page: the payment provider tells our server a moment
 * later, so ask again every few seconds until the change is there.
 * `state`: idle → waiting → done | late (not there after a minute).
 */
export function usePaymentReturn(active: boolean, arrived: () => Promise<boolean>) {
  const [state, setState] = useState<'idle' | 'waiting' | 'done' | 'late'>('idle')
  const check = useRef(arrived)
  check.current = arrived
  useEffect(() => {
    if (!active) return
    let stop = false
    let timer: ReturnType<typeof setTimeout>
    const until = Date.now() + FOR_MS
    setState('waiting')
    const run = async () => {
      const there = await check.current().catch(() => false)
      if (stop) return
      if (there) setState('done')
      else if (Date.now() >= until) setState('late')
      else timer = setTimeout(run, EVERY_MS)
    }
    void run()
    return () => { stop = true; clearTimeout(timer) }
  }, [active])
  return { state, dismiss: () => setState('idle') }
}
