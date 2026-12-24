// Text typed by a person, inside the filters of a PostgREST request.

/** A LIKE / ILIKE pattern that means exactly this text ("*" is a wildcard for PostgREST and cannot be escaped: it stands for one character). */
export const likeText = (v: string): string => v.replace(/[\\%_]/g, '\\$&').replace(/\*/g, '_')

/** A value inside `.or(…)`: quoted, so commas, dots, brackets and colons keep no meaning. */
export const orValue = (v: string): string => `"${v.replace(/["\\]/g, '\\$&')}"`

/** Array literal for `.contains()` / `.overlaps()` on text[]: a list is joined without quotes there, which breaks at commas, quotes and brackets. */
export const textArray = (values: string[]): string => `{${values.map(v => `"${v.replace(/["\\]/g, '\\$&')}"`).join(',')}}`
