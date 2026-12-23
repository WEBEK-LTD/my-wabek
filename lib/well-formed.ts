// Text cut at a fixed length can end in half an emoji. JSON.stringify writes that half as an
// escape (\ud83d), and the database, Apple, Google, Meta and the AI providers refuse the whole
// request because of it: the notification, the log row or the message was lost. The database
// refuses NUL characters the same way. Both are dropped here, where a request leaves.

const BROKEN = /(\\\\)|\\u(?:0000|d[89a-f][0-9a-f]{2})/gi

/** JSON written by JSON.stringify, without half emojis and NUL characters. */
export function wellFormedJson(json: string): string {
  // Whole emojis are never written as escapes; "\\" is a backslash of the text itself.
  return json.includes('\\u') ? json.replace(BROKEN, (_, backslash) => backslash || '') : json
}

/** fetch for JSON requests that carry people's text. */
export const wellFormedFetch: typeof fetch = (input, init) =>
  fetch(input, typeof init?.body === 'string' ? { ...init, body: wellFormedJson(init.body) } : init)

/** The same for axios: `axios.post(url, body, { transformRequest: wellFormedBody, … })`. */
export const wellFormedBody = [(body: unknown, headers?: { set?: (name: string, value: string) => void }) => {
  headers?.set?.('Content-Type', 'application/json')
  return wellFormedJson(JSON.stringify(body))
}]
