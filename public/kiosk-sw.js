// WABEK shop tablet (/kiosk) — keeps the kiosk page and its scripts available
// offline. Navigation: network first, cached copy when offline. Build assets
// (/_next/static, fonts, the logo): cache first. API calls are never cached
// (the page queues submissions itself while offline).
const CACHE = 'wabek-kiosk-v1'

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(['/kiosk'])).catch(() => {}))
  self.skipWaiting()
})

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('wabek-kiosk-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()))
})

self.addEventListener('fetch', event => {
  const req = event.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return
  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put('/kiosk', copy)).catch(() => {}); return res })
      .catch(() => caches.match('/kiosk').then(r => r || Response.error())))
    return
  }
  if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/fonts/') || url.pathname.startsWith('/brand/') || url.pathname === '/kiosk.webmanifest') {
    event.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {}) } return res })))
  }
})
