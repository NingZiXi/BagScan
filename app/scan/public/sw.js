// 扫码页缓存自己：打开过一次以后，官网连不上时也能扫。先用缓存，再在后台取新的，下次打开生效。
const NAME = 'bagscan-scan';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  e.respondWith(
    caches.open(NAME).then(async (c) => {
      const hit = await c.match(e.request, { ignoreSearch: true });
      // 带内容指纹的文件不会变，有缓存就不用再取
      if (hit && e.request.url.includes('/assets/')) return hit;
      const fresh = fetch(e.request).then((r) => {
        if (r.ok) void c.put(e.request, r.clone());
        return r;
      });
      if (!hit) return fresh;
      e.waitUntil(fresh.catch(() => undefined));
      return hit;
    }),
  );
});
