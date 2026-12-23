import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// PostgREST answers 400 when a function's rows are filtered or sorted by a column that is not selected.
test('contacts looked up through a function select the columns they are matched by', () => {
  const src = readFileSync('lib/journeys/entry.ts', 'utf8')
  assert.match(src, /MATCH_COLS = \['id', 'created_at', \.\.\.SEGMENT_FIELDS\]/)
  assert.doesNotMatch(src, /(unseen\([^\n]*|p_ids: ids \}\))\.select\('id'\)/)
})
