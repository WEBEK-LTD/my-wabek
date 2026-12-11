'use strict'
const { baseUrl, flatten } = require('../lib')

/** A REST-hook trigger for one WABEK event (subscribe / unsubscribe / perform / performList). */
module.exports = function makeTrigger({ event, noun, label, description, sample }) {
  const key = event.replace(/\./g, '_')
  return {
    key, noun,
    display: { label, description },
    operation: {
      type: 'hook',
      performSubscribe: async (z, bundle) => {
        const r = await z.request({ url: `${baseUrl(bundle)}/api/v1/hooks`, method: 'POST', body: { event, target_url: bundle.targetUrl, source: 'zapier' } })
        return r.data // { id, … } → bundle.subscribeData
      },
      performUnsubscribe: async (z, bundle) => {
        const r = await z.request({ url: `${baseUrl(bundle)}/api/v1/hooks/${encodeURIComponent(bundle.subscribeData.id)}`, method: 'DELETE', skipThrowForStatus: true })
        return r.status === 404 ? { deleted: true } : r.data
      },
      perform: async (z, bundle) => {
        const body = bundle.cleanedRequest || {}
        if (body.event !== event || !body.data) return []
        return [flatten(event, body.data, `${event}:${body.created_at || ''}`)]
      },
      performList: async (z, bundle) => {
        const r = await z.request({ url: `${baseUrl(bundle)}/api/v1/hooks/samples`, method: 'GET', params: { event, limit: 3 } })
        return Array.isArray(r.data) ? r.data : []
      },
      sample,
    },
  }
}
