/**
 * Saves a draft that goes on changing while it is being saved: one request at a time, and always
 * once more when something changed meanwhile. "Saved" means that the latest state is saved.
 */
export function draftSaver<T>(first: T, send: (draft: T) => Promise<unknown>) {
  let latest = first
  let saved = first
  let running: Promise<boolean> | null = null
  const run = async () => {
    while (latest !== saved) {
      const draft = latest
      try { await send(draft) } catch { return false }
      saved = draft
    }
    return true
  }
  return {
    set(draft: T) { latest = draft },
    /** What came from the server: nothing to save. */
    reset(draft: T) { latest = draft; saved = draft },
    get dirty() { return latest !== saved },
    get saving() { return running !== null },
    /** Resolves once nothing is left to save; false when a request failed (then it is still to be saved). */
    flush(): Promise<boolean> {
      if (!running) running = run().finally(() => { running = null })
      return running
    },
  }
}
