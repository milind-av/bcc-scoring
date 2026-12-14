/* Offline shell for the BCC web app. Network first, so a new deployment is used as soon as it is reachable;
 * the cached copy opens the app without a connection. API calls and club data are never cached here. */
const CACHE = 'bcc-app-__VERSION__';
const APP_JS = '/app/app.js?v=__VERSION__';
const SHELL = ['/app/', APP_JS, '/app/manifest.webmanifest', '/app/icon.png'];
self.addEventListener('install', event => { event.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('bcc-app-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith('/app/')) return;
  const key = url.pathname === '/app/index.html' ? '/app/' : url.pathname + url.search;
  event.respondWith(fetch(event.request, { cache: 'no-cache' }).then(response => {
    if (response.ok && SHELL.includes(key)) { const copy = response.clone(); caches.open(CACHE).then(c => c.put(key, copy)); }
    return response;
  }).catch(() => caches.match(key).then(hit => hit || caches.match('/app/'))));
});

// Live-score notifications. The server sends { title, body, tag, url, renotify }; score updates for a match share
// one tag, so on Android and desktop each over replaces the last instead of piling up.
self.addEventListener('push', event => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { title: 'BCC', body: event.data ? event.data.text() : '' }; }
  event.waitUntil(self.registration.showNotification(d.title || 'BCC live score', {
    body: d.body || '', tag: d.tag || 'bcc', renotify: Boolean(d.renotify), icon: '/app/icon.png', badge: '/app/icon.png',
    data: { url: d.url || '/app/' }, timestamp: Date.now()
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = new URL((event.notification.data && event.notification.data.url) || '/app/', self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const open = list.find(c => c.url.startsWith(self.registration.scope));
    if (open) return open.focus().then(c => (c && c.navigate ? c.navigate(url) : null)).catch(() => self.clients.openWindow(url));
    return self.clients.openWindow(url);
  }));
});
