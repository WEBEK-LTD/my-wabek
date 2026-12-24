/** "abc", "#ABC", "a1b2c3" → "#aabbcc" / "#a1b2c3"; anything else → null. */
export function hexColor(v: unknown): string | null {
  const m = typeof v === 'string' ? /^\s*#?([0-9a-f]{3}|[0-9a-f]{6})\s*$/i.exec(v) : null
  if (!m) return null
  const h = m[1].toLowerCase()
  return `#${h.length === 3 ? h.split('').map(c => c + c).join('') : h}`
}
