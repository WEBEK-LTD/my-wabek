// When the copy of a number's login goes to the database. The copy is the whole
// auth folder (thousands of key files, megabytes for a busy number), and a key
// changes with nearly every message.
//
// Without a lasting disk the copy is the only thing that survives a deploy, so
// every change is copied. With one (SESSIONS_DIR) it is a spare: at most one
// copy every half hour per number, except right after the number was linked.
const EVERY_MS = 30 * 60 * 1000
// A database that did not take the copy is left alone for a while.
const AFTER_FAILURE_MS = 5 * 60 * 1000

/** copy(instanceId) → true when the copy was saved. */
function createBackupSchedule({ copy, persistent, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const timers = new Map()   // id → the timer waiting to copy
  const notBefore = new Map()   // id → earliest time of the next copy

  async function run(id) {
    timers.delete(id)
    const mark = now() + EVERY_MS
    notBefore.set(id, mark)
    const saved = await copy(id)
    // Forgotten (or started again) while the copy was on its way: nothing to note.
    if (!saved && notBefore.get(id) === mark) notBefore.set(id, now() + AFTER_FAILURE_MS)
  }

  return {
    /** The login changed. `linked`: a phone has just accepted it, copy it now. */
    changed(id, { delayMs = 2000, linked = false } = {}) {
      let wait = delayMs
      if (persistent && !linked) {
        if (timers.has(id)) return   // the waiting copy takes this change along
        wait = Math.max(delayMs, (notBefore.get(id) || 0) - now())
      }
      clearTimer(timers.get(id))
      timers.set(id, setTimer(() => run(id), wait))
    },
    forget(id) {
      clearTimer(timers.get(id))
      timers.delete(id)
      notBefore.delete(id)
    },
  }
}

module.exports = { createBackupSchedule, EVERY_MS, AFTER_FAILURE_MS }
