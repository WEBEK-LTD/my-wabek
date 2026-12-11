import test from 'node:test'
import assert from 'node:assert/strict'
import { categoryForMime, cleanFileName, fitsQuota, previewKind, sizeParts } from '@/lib/crm-support/file-types'

test('category and preview kind from MIME', () => {
  assert.equal(categoryForMime('image/png'), 'image')
  assert.equal(categoryForMime('application/pdf'), 'document')
  assert.equal(categoryForMime('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), 'document')
  assert.equal(categoryForMime('application/zip'), 'other')
  assert.equal(previewKind('application/pdf'), 'pdf')
  assert.equal(previewKind('text/csv'), 'sheet')
  assert.equal(previewKind(null), 'file')
})

test('quota: unlimited, none and a finite allowance', () => {
  assert.equal(fitsQuota(10, 10, -1), true)
  assert.equal(fitsQuota(0, 1, 0), false)
  assert.equal(fitsQuota(1024 * 1024, 1024 * 1024, 2), true)
  assert.equal(fitsQuota(1024 * 1024, 1024 * 1024 + 1, 2), false)
})

test('sizes and names', () => {
  assert.deepEqual(sizeParts(512), { value: 512, unit: 'B' })
  assert.deepEqual(sizeParts(1536), { value: 1.5, unit: 'KB' })
  assert.deepEqual(sizeParts(5 * 1024 * 1024), { value: 5, unit: 'MB' })
  assert.equal(cleanFileName('C:\\Users\\x\\passport scan.pdf'), 'passport scan.pdf')
  assert.equal(cleanFileName('../../etc/<pw>'), 'pw')
  assert.equal(cleanFileName('   '), 'file')
})
