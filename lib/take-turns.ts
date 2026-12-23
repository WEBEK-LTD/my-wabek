// Background jobs serve every account. The rows of one account must not fill a
// whole run, so accounts take turns: everybody's first row, then everybody's
// second, … (the order inside an account stays as it was).

export function takeTurns<T>(rows: T[], accountOf: (row: T) => string): T[] {
  const seen = new Map<string, number>()
  return rows
    .map((row, i) => {
      const key = accountOf(row)
      const turn = seen.get(key) || 0
      seen.set(key, turn + 1)
      return { row, i, turn }
    })
    .sort((a, b) => a.turn - b.turn || a.i - b.i)
    .map(x => x.row)
}

/** Time for the next row when `waiting` rows (this one included) share what is left of a run. */
export function timeShare(leftMs: number, waiting: number, minMs = 3000): number {
  return Math.max(0, Math.min(leftMs, Math.max(minMs, leftMs / Math.max(1, waiting))))
}
