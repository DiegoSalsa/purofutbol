const NAME = 'purofutbol-guide-shell-v1'
const shell = new URL('./guide.html', self.registration.scope).href

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(NAME)
    const response = await fetch(shell, { cache: 'reload' })
    if (!response.ok) throw new Error('No se pudo guardar la guía')
    const html = await response.clone().text()
    const assets = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(([, path]) => new URL(path, shell))
      .filter((url) => url.origin === self.location.origin && /\/assets\/[\w.-]+$/.test(url.pathname))
    await cache.addAll([...assets.map((url) => url.href), new URL('./guide-icons.svg', shell).href])
    await cache.put(shell, response)
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys()
    await Promise.all(names.filter((name) => name.startsWith('purofutbol-guide-shell-') && name !== NAME)
      .map((name) => caches.delete(name)))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (url.origin !== self.location.origin || event.request.method !== 'GET') return
  const start = new URL(self.registration.scope)
  if (event.request.mode === 'navigate' && (url.pathname === start.pathname || url.href === shell)) {
    event.respondWith((async () => {
      try { return await fetch(event.request) }
      catch { return (await caches.match(shell)) ?? Response.error() }
    })())
    return
  }
  if (/\/assets\/[\w.-]+$/.test(url.pathname) || url.pathname.endsWith('/guide-icons.svg')) {
    event.respondWith((async () => {
      const cache = await caches.open(NAME)
      const stored = await cache.match(event.request)
      if (stored) return stored
      const response = await fetch(event.request)
      if (response.ok) await cache.put(event.request, response.clone())
      return response
    })())
  }
})
