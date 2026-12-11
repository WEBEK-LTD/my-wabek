'use strict'
const { baseUrl, DEFAULT_BASE } = require('./lib')

// Custom auth: the account's WABEK API key, sent as X-API-Key (see index.js beforeRequest).
module.exports = {
  type: 'custom',
  fields: [
    {
      key: 'api_key', label: 'API key', required: true, type: 'password',
      helpText: 'In WABEK: Settings → API keys → New key. Give it the "Zapier & Make: triggers" permission and the permissions of the actions you use.',
    },
    {
      key: 'base_url', label: 'WABEK address', required: false, type: 'string', default: DEFAULT_BASE,
      helpText: 'Only change this if your account uses its own domain.',
    },
  ],
  test: async (z, bundle) => {
    const r = await z.request({ url: `${baseUrl(bundle)}/api/v1/hooks/me`, method: 'GET' })
    return r.data
  },
  // The test's result is available as bundle.inputData here.
  connectionLabel: (z, bundle) => bundle.inputData.name || bundle.inputData.key_name || 'WABEK',
}
