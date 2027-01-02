'use client'

import { useEffect } from 'react'

// Registers the PWA service worker (public/sw.js). A separate client
// component because the root layout is a server component (it exports
// `metadata`, which can't coexist with 'use client').
export function ServiceWorkerRegister() {
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        // Installability/offline reopen is a nice-to-have, not load-bearing -
        // if registration fails (unsupported browser, blocked), the app
        // still works normally, just without the offline-reopen fallback.
      })
    }
  }, [])
  return null
}
