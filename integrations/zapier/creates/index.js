'use strict'
const { baseUrl } = require('../lib')

const post = (path, pick) => async (z, bundle) => {
  const r = await z.request({ url: `${baseUrl(bundle)}${path}`, method: 'POST', body: pick(bundle.inputData) })
  return r.data
}
const clean = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ''))
const tags = v => (Array.isArray(v) ? v : String(v || '').split(',')).map(s => String(s).trim()).filter(Boolean)

// Actions = WABEK's existing public endpoints (same rules as the API).
module.exports = [
  {
    key: 'upsert_contact', noun: 'Contact',
    display: { label: 'Create or Update Contact', description: 'Adds a contact, or updates the one with this phone number.' },
    operation: {
      inputFields: [
        { key: 'phone', label: 'Phone (international, digits)', required: true },
        { key: 'name', label: 'Name' },
        { key: 'email', label: 'Email' },
        { key: 'tags', label: 'Tags', list: true },
      ],
      perform: post('/api/v1/contacts', d => clean({ phone: d.phone, name: d.name, email: d.email, tags: d.tags ? tags(d.tags) : undefined })),
      sample: { contact: { id: 'c1', phone: '966500000000', name: 'Sara' }, created: true },
    },
  },
  {
    key: 'create_deal', noun: 'Deal',
    display: { label: 'Create Deal', description: 'Creates a deal in your CRM pipeline.' },
    operation: {
      inputFields: [
        { key: 'title', label: 'Title', required: true },
        { key: 'value', label: 'Value', type: 'number' },
        { key: 'currency', label: 'Currency (ISO code)', helpText: 'e.g. SAR, AED, USD' },
        { key: 'pipeline_id', label: 'Pipeline ID' },
        { key: 'stage_id', label: 'Stage ID' },
        { key: 'contact_id', label: 'Contact ID' },
        { key: 'expected_close_date', label: 'Expected close date (YYYY-MM-DD)' },
        { key: 'notes', label: 'Notes', type: 'text' },
      ],
      perform: post('/api/v1/crm/deals', d => clean({ ...d, value: d.value === undefined || d.value === '' ? undefined : Number(d.value) })),
      sample: { deal: { id: 'd1', title: 'Website redesign', value: 1200, currency: 'SAR', status: 'open' } },
    },
  },
  {
    key: 'create_task', noun: 'Task',
    display: { label: 'Create Task', description: 'Creates a CRM task, optionally linked to a contact or a deal.' },
    operation: {
      inputFields: [
        { key: 'title', label: 'Title', required: true },
        { key: 'description', label: 'Description', type: 'text' },
        { key: 'priority', label: 'Priority', choices: ['low', 'normal', 'high', 'urgent'] },
        { key: 'due_at', label: 'Due', type: 'datetime' },
        { key: 'contact_id', label: 'Contact ID' },
        { key: 'deal_id', label: 'Deal ID' },
      ],
      perform: post('/api/v1/crm/tasks', d => clean(d)),
      sample: { task: { id: 't1', title: 'Call back', status: 'open' } },
    },
  },
  {
    key: 'send_message', noun: 'Message',
    display: { label: 'Send WhatsApp Message', description: 'Sends a WhatsApp message from your number (opt-outs and plan limits apply).' },
    operation: {
      inputFields: [
        { key: 'to', label: 'To (phone, international digits)', required: true },
        { key: 'message', label: 'Message', type: 'text', required: true },
        { key: 'instance_id', label: 'Number ID (optional)', helpText: 'Leave empty to use your default number.' },
      ],
      perform: post('/api/v1/send', d => clean({ to: d.to, message: d.message, instance_id: d.instance_id })),
      sample: { success: true, message_id: 'm1' },
    },
  },
]
