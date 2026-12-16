// 앱 화면을 휴대폰에 저장해 두어, 인터넷이 느려도 바로 열리게 함.
// 출석·기도제목·공지 데이터는 저장하지 않고 항상 서버에서 새로 받아옴.
// index.html 등을 고친 뒤에는 아래 VERSION 숫자를 하나 올려 주세요. (앱 화면은 인터넷이 되면 항상 최신으로 받아요)
const VERSION = 'kk-v8';
const SHELL = ['./', './index.html', './config.js', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, {cache: 'reload'})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;   // 서버(Supabase) 요청은 건드리지 않음
  if (e.request.mode === 'navigate') {
    // 앱 화면: 인터넷이 되면 항상 최신 버전, 4초 안에 안 오면 저장본
    e.respondWith(caches.open(VERSION).then(async cache => {
      const saved = await cache.match('./index.html');
      const net = fetch(e.request, {cache: 'no-cache'}).then(res => { if (res.ok) cache.put('./index.html', res.clone()); return res; });
      if (!saved) return net;
      return Promise.race([net.catch(() => saved), new Promise(r => setTimeout(() => r(saved), 4000))]);
    }));
    return;
  }
  e.respondWith(caches.open(VERSION).then(async cache => {
    const hit = await cache.match(e.request, {ignoreSearch: true});
    const net = fetch(e.request).then(res => { if (res.ok) cache.put(e.request, res.clone()); return res; }).catch(() => hit);
    return hit || net;
  }));
});
