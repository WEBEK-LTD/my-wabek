import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  attachmentMime, attachmentKind, selectEmailAttachments, attachmentsOf,
  EMAIL_MAX_FILES, EMAIL_MAX_FILE_BYTES, EMAIL_MAX_TOTAL_BYTES,
} from '../../lib/channels/email-attachments'
import { attachmentName, mailgunMultipart, sendgridBody, sesBody, type EmailProviderConfig } from '../../lib/channels/email-transport'

test('mime from declared type or extension', () => {
  assert.equal(attachmentMime('application/PDF; name=x', 'x'), 'application/pdf')
  assert.equal(attachmentMime('application/octet-stream', 'report.docx'), 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')
  assert.equal(attachmentMime(null, 'photo.JPG'), 'image/jpeg')
  assert.equal(attachmentMime('image/jpg', null), 'image/jpeg')
  assert.equal(attachmentMime(null, 'tool.exe'), '')
  assert.equal(attachmentKind('image/png'), 'image')
  assert.equal(attachmentKind('application/pdf'), 'document')
})

test('selection: type, size, count, total, signature logos', () => {
  const f = (filename: string, size: number, mime: string | null = null, inline = false) => ({ filename, size, mime, inline })
  const { keep, skipped } = selectEmailAttachments([
    f('a.pdf', 1000), f('virus.exe', 10, 'application/x-msdownload'), f('page.html', 10, 'text/html'),
    f('huge.pdf', EMAIL_MAX_FILE_BYTES + 1), f('empty.txt', 0), f('logo.png', 5000, 'image/png', true), f('photo.png', 50_000, 'image/png', true),
  ])
  assert.deepEqual(keep.map(k => k.filename), ['a.pdf', 'photo.png'])
  assert.equal(keep[0].mime, 'application/pdf')
  assert.deepEqual(skipped.map(s => `${s.filename}:${s.reason}`), ['virus.exe:type', 'page.html:type', 'huge.pdf:too_large', 'empty.txt:empty'])

  const many = Array.from({ length: EMAIL_MAX_FILES + 2 }, (_, i) => f(`f${i}.pdf`, 10))
  const r = selectEmailAttachments(many)
  assert.equal(r.keep.length, EMAIL_MAX_FILES); assert.equal(r.skipped.filter(s => s.reason === 'too_many').length, 2)

  const big = Math.floor(EMAIL_MAX_TOTAL_BYTES * 0.4) // 8 MB: two fit, the third goes over the total
  const t = selectEmailAttachments([f('1.pdf', big), f('2.pdf', big), f('3.pdf', big), f('4.pdf', 10)])
  assert.deepEqual(t.keep.map(k => k.filename), ['1.pdf', '2.pdf', '4.pdf'])
  assert.equal(t.skipped[0].reason, 'total_size')
})

test('stored attachments are validated for the dashboard', () => {
  assert.deepEqual(attachmentsOf(null), [])
  assert.deepEqual(attachmentsOf({ attachments: 'x' }), [])
  const out = attachmentsOf({ attachments: [{ url: 'https://s/x.pdf', mime: 'application/pdf', filename: 'x.pdf', size: 3 }, { url: 'javascript:alert(1)' }, { url: 'http://s/y' }] })
  assert.deepEqual(out, [{ url: 'https://s/x.pdf', mime: 'application/pdf', filename: 'x.pdf', size: 3 }])
})

const cfg = (provider: EmailProviderConfig['provider']): EmailProviderConfig => ({ provider, from_email: 'shop@x.co', from_name: 'Shop' })
const mail = { to: 'c@y.co', subject: 'Re: Hi', text: 'Hello', attachments: [{ filename: 'a/b"c.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF') }] }

test('outgoing attachments per provider', async () => {
  assert.equal(attachmentName('a/b"c\r\n.pdf'), 'a_b_c__.pdf')
  const sg = sendgridBody(cfg('sendgrid'), mail) as unknown as { attachments: { content: string; filename: string; type: string; disposition: string }[] }
  assert.deepEqual(sg.attachments, [{ content: Buffer.from('%PDF').toString('base64'), filename: 'a_b_c.pdf', type: 'application/pdf', disposition: 'attachment' }])
  const ses = sesBody(cfg('ses'), mail) as unknown as { Content: { Simple: { Attachments: { FileName: string; RawContent: string }[] } } }
  assert.equal(ses.Content.Simple.Attachments[0].FileName, 'a_b_c.pdf')
  const fd = mailgunMultipart({ ...cfg('mailgun'), mailgun: { api_key: 'k', domain: 'x.co', region: 'us' } }, mail)
  assert.equal(fd.get('subject'), 'Re: Hi')
  const file = fd.get('attachment') as File
  assert.equal(file.name, 'a_b_c.pdf')
  assert.equal(Buffer.from(await file.arrayBuffer()).toString(), '%PDF')
  // No attachments → no field.
  assert.equal('attachments' in sendgridBody(cfg('sendgrid'), { to: 'c@y.co', subject: 's', text: 't' }), false)
})
