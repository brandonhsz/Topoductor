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
    badge: '/badge-96.png',
    data: { topo: data.topo && typeof data.topo === 'object' ? data.topo : null }
  }
  event.waitUntil(self.registration.showNotification(title, options))
})

// The Topo app opens the push's host and session; /open-in-topo hands it topo://push-open.
function openInTopoUrl(topo) {
  const params = new URLSearchParams()
  const fields = {
    host: topo && topo.hostFingerprint,
    worktree: topo && topo.worktreeId,
    pane: topo && topo.paneKey,
    exec: topo && topo.executionHost,
    id: topo && topo.notificationId
  }
  for (const key of Object.keys(fields)) {
    if (typeof fields[key] === 'string' && fields[key]) {
      params.set(key, fields[key])
    }
  }
  return '/open-in-topo.html#' + params.toString()
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = openInTopoUrl(event.notification.data && event.notification.data.topo)
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ('navigate' in client) {
          return client.navigate(url).then((opened) => (opened || client).focus())
        }
      }
      return self.clients.openWindow ? self.clients.openWindow(url) : undefined
    })
  )
})
