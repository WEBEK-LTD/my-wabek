'use strict'
const authentication = require('./authentication')
const triggers = require('./triggers')
const creates = require('./creates')

const addApiKey = (request, z, bundle) => {
  if (bundle.authData && bundle.authData.api_key) request.headers['X-API-Key'] = bundle.authData.api_key
  request.headers.Accept = 'application/json'
  return request
}

// WABEK errors are { error, code }: show the message in Zapier.
const handleErrors = (response, z) => {
  if (response.status === 401) throw new z.errors.RefreshAuthError('Invalid WABEK API key')
  if (response.status >= 400 && !response.skipThrowForStatus) {
    const d = response.json || {}
    throw new z.errors.Error(d.error || `WABEK error ${response.status}`, d.code || 'wabek_error', response.status)
  }
  return response
}

module.exports = {
  version: require('./package.json').version,
  platformVersion: require('zapier-platform-core').version,
  authentication,
  beforeRequest: [addApiKey],
  afterResponse: [handleErrors],
  triggers: Object.fromEntries(triggers.map(t => [t.key, t])),
  creates: Object.fromEntries(creates.map(c => [c.key, c])),
}
