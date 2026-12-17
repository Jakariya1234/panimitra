self.addEventListener('push', e => e.waitUntil(self.registration.showNotification('PaniMitra · పని మిత్ర', {
  body: 'కొత్త పని వచ్చింది! · New work!', icon: '/icon.svg', vibrate: [300, 100, 300], tag: 'job', renotify: true })));
self.addEventListener('notificationclick', e => { e.notification.close(); e.waitUntil(clients.openWindow('/')); });
self.addEventListener('fetch', () => {});
