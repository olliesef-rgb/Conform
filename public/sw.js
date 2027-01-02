// Minimal service worker for Conform. Two jobs:
//   1. Make the app installable (add-to-home-screen needs a fetch handler).
//   2. Let a page that's already been opened once reopen with no signal,
//      instead of a browser error page - useful for Site Capture, which is
//      specifically meant for poor-coverage areas. This is NOT a full
//      offline-first cache of the app; actual data (ITPs, notices,
//      resourcing lines) still needs a connection. Photo uploads queue
//      separately in IndexedDB (src/lib/offlineCaptureQueue.ts), not here.

const CACHE_NAME = 'conform-shell-v1'

self.addEventListener('install', event => {
  self.skipWaiting()
})

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    )
  )
  self.clients.claim()
})

self.addEventListener('fetch', event => {
  const { request } = event
  if (request.method !== 'GET') return

  // API and Supabase calls should never be served from cache - always go to
  // the network (or fail, so the page's own "no signal" handling kicks in).
  const url = new URL(request.url)
  if (url.pathname.startsWith('/api/')) return

  event.respondWith(
    fetch(request)
      .then(response => {
        const copy = response.clone()
        caches.open(CACHE_NAME).then(cache => cache.put(request, copy)).catch(() => {})
        return response
      })
      .catch(async () => {
        const cached = await caches.match(request)
        if (cached) return cached
        if (request.mode === 'navigate') {
          return new Response(
            '<!DOCTYPE html><html><body style="font-family:sans-serif;background:#FFFBF5;color:#0F1923;padding:40px;text-align:center;">' +
            '<h2>No signal</h2><p>This page hasn\'t been opened before on this connection, so it can\'t load offline yet. Try again once you have signal.</p>' +
            '</body></html>',
            { headers: { 'Content-Type': 'text/html' } }
          )
        }
        return new Response('', { status: 504 })
      })
  )
})
