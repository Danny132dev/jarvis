// Minimal service worker: it exists so the dashboard can be installed as an
// app. It caches nothing — every request goes to the network, because JARVIS
// is only useful when it can reach the bridge.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
self.addEventListener('fetch', () => {})
