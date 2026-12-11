import test from 'node:test'
import assert from 'node:assert/strict'
import {
  checkSymbol, cleanPrefix, hasValidCheck, isOurFormat, labelBox, layoutById, LABEL_LAYOUTS, makeSerial, makeSerials, normalizeSerial,
  PAGE_MM, perSheet, SERIAL_ALPHABET, serialUrl,
} from '@/lib/field-team/core/serials'

let seed = 42
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)

test('serial format: PREFIX-BODY-C with a valid check symbol', () => {
  const s = makeSerial('ac-1', rnd)
  assert.match(s, /^AC1-[2-9A-HJKMNP-TV-Z]{8}-[2-9A-HJKMNP-TV-Z]$/)
  assert.ok(hasValidCheck(s))
  assert.ok(isOurFormat(s))
  assert.match(makeSerial('', rnd), /^[A-Z0-9]{8}-[A-Z0-9]$/)
})

test('a single wrong symbol or a neighbour swap is caught', () => {
  for (let k = 0; k < 200; k++) {
    const s = makeSerial('X', rnd)
    const [, body, check] = s.split('-')
    const i = k % 8
    const wrong = SERIAL_ALPHABET[(SERIAL_ALPHABET.indexOf(body[i]) + 1 + (k % 27)) % SERIAL_ALPHABET.length]
    const typo = body.slice(0, i) + wrong + body.slice(i + 1)
    const pair = { a: SERIAL_ALPHABET.indexOf(body[i]), b: SERIAL_ALPHABET.indexOf(wrong) }
    if (Math.abs(pair.a - pair.b) !== 29) assert.notEqual(checkSymbol(typo), check, `${body} → ${typo}`)
    if (i < 7 && body[i] !== body[i + 1]) {
      const sw = body.slice(0, i) + body[i + 1] + body[i] + body.slice(i + 2)
      const d = SERIAL_ALPHABET.indexOf(body[i]) - SERIAL_ALPHABET.indexOf(body[i + 1])
      if (d % 29 !== 0) assert.notEqual(checkSymbol(sw), check)
    }
  }
})

test('normalizeSerial: case, separators and Arabic digits; rejects junk', () => {
  assert.equal(normalizeSerial(' ac1 abcd ٢٣٤٥ k '), 'AC1-ABCD-2345-K')
  assert.equal(normalizeSerial('ab_cd.ef—gh'), 'AB-CD-EF-GH')
  assert.equal(normalizeSerial('x'), null)
  assert.equal(normalizeSerial(42), null)
  assert.equal(normalizeSerial('<script>'), 'SCRIPT')
})

test('makeSerials returns distinct serials and skips taken ones', () => {
  const taken = new Set(makeSerials('P', 5, rnd))
  const more = makeSerials('P', 300, rnd, taken)
  assert.equal(new Set(more).size, 300)
  for (const s of more) assert.ok(!taken.has(s))
  assert.equal(cleanPrefix('ab-c d!1234567'), 'ABCD12')
})

test('label layouts fit on their page', () => {
  for (const l of LABEL_LAYOUTS) {
    const page = PAGE_MM[l.page]
    const last = labelBox(l, perSheet(l) - 1)
    assert.equal(last.page, 0)
    assert.ok(last.x + l.w <= page.w + 0.01, `${l.id} width`)
    assert.ok(last.y + l.h <= page.h + 0.01, `${l.id} height`)
    assert.equal(labelBox(l, perSheet(l)).page, 1)
  }
  assert.equal(layoutById('nope').id, 'a4_3x8')
})

test('QR URL encodes slug and serial', () => {
  assert.equal(serialUrl('https://waabek.com/', 'drill-x', 'AB-CDEFGHJK-2'), 'https://waabek.com/warranty/drill-x?s=AB-CDEFGHJK-2')
})
