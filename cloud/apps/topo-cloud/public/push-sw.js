// Plain static service worker for Topo account web push. Served verbatim (no bundler) from /push-sw.js.
// Payload shape comes from cloud/apps/push's webPushPayload(): { title, body, tag, silent, topo }.

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = {}
  }
  const title = typeof data.title === 'string' && data.title ? data.title : 'Topo'
  const options = {
    body: typeof data.body === 'string' ? data.body : '',
    tag: typeof data.tag === 'string' ? data.tag : undefined,
    silent: data.silent === true,
    // iOS uses the home-screen icon instead; Android and desktop browsers read these.
    icon: '/icon-192.png',
    badge: '/badge-96.png'
  }
  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          return client.focus()
        }
      }
      if (self.clients.openWindow) {
        // Web sessions are where a phone reaches the host that sent this.
        return self.clients.openWindow('/sessions')
      }
      return undefined
    })
  )
})
