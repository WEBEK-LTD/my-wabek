// "Basic" Authorization header (works in Node >= 16 and browsers, no Buffer import).
export function basicAuth(user: string, pass: string): string {
  const raw = `${user}:${pass}`
  const bytes = new TextEncoder().encode(raw)
  let bin = ''
  bytes.forEach(b => { bin += String.fromCharCode(b) })
  return `Basic ${btoa(bin)}`
}
