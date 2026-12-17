// Job File's service worker: an installability shim only, no caching - every
// request just goes straight to the network, so there's no Cache Storage to
// go stale and no version to remember to bump. Same no-cache pattern Fraza
// uses, minus the OneSignal import (Job File has no push notifications).
self.addEventListener('install', (event) => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  event.respondWith(fetch(event.request));
});