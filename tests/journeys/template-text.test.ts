import { test } from 'node:test'
import assert from 'node:assert/strict'
import { templateText } from '@/lib/journeys/template-text'

const body = (text: string) => ({ type: 'BODY', text })

test('a QR number sends what the customer would read, never the bare values or the name', () => {
  assert.deepEqual(templateText({ components: [{ type: 'HEADER', format: 'TEXT', text: 'Hello' }, body('Hi {{1}}, {{2}} off'), { type: 'FOOTER', text: 'Shop' }, { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Open', url: 'https://x.co' }, { type: 'QUICK_REPLY', text: 'Yes' }] }] }, ['Ahmed', '10%']),
    { text: 'Hello\n\nHi Ahmed, 10% off\n\nShop\n\nOpen: https://x.co' })
  assert.deepEqual(templateText({ components: [body('Hi {{name}}, order {{no}}')] }, ['Ahmed', '7']), { text: 'Hi Ahmed, order 7' })
})

test('a template that cannot be written as text is refused with its reason', () => {
  assert.deepEqual(templateText({ components: [body('Hi {{1}}')] }, []), { problem: 'template_values' })
  assert.deepEqual(templateText({ components: [{ type: 'HEADER', format: 'IMAGE' }, body('Hi')] }, []), { problem: 'template_media' })
  assert.deepEqual(templateText({ components: [body('Hi'), { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Open', url: 'https://x.co/{{1}}' }] }] }, []), { problem: 'template_values' })
  assert.deepEqual(templateText({}, []), { problem: 'template_not_found' })
})
