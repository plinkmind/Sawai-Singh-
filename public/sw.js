// PlinkMind Sales — lets the app be installed on a phone or computer ("Add to Home screen").
// It does not store pages offline, so you always see live data.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => { /* network only */ });
