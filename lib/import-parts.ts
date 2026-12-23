// Imports are sent in several requests: the host never delivers a body over
// about 6 MB and stops a request after a few seconds.

/** Rows in order, at most `maxRows` and about `maxBytes` of JSON per part. */
export function importParts<T>(rows: T[], maxRows = 500, maxBytes = 1_000_000): T[][] {
  const encoder = new TextEncoder()
  const parts: T[][] = []
  let size = 0
  for (const row of rows) {
    const bytes = encoder.encode(JSON.stringify(row)).length + 1
    const last = parts[parts.length - 1]
    if (last && last.length < maxRows && size + bytes <= maxBytes) { last.push(row); size += bytes }
    else { parts.push([row]); size = bytes }
  }
  return parts
}
