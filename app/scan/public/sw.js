// 扫码页缓存自己：打开过一次以后，官网连不上时也能扫。先用缓存，再在后台取新的，下次打开生效。
// 识别程序由 decoder.ts 自己存（bagscan-scan）。最早那版的页面会把旧的自己写回 bagscan-scan，所以页面另用一个名字。
const NAME = 'bagscan-scan-page';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(
    caches.open(NAME).then(async (c) => {
      const hit = await c.match(self.registration.scope);
      const fresh = fetch(e.request).then((r) => {
        if (r.ok) void c.put(self.registration.scope, r.clone());
        return r;
      });
      if (!hit) return fresh;
      e.waitUntil(fresh.catch(() => undefined));
      return hit;
    }),
  );
});
