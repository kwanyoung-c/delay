const CACHE_NAME = 'delay-cam-v1';

// 앱 셸(App Shell) 캐시 대상
const SHELL_URLS = [
  '/',
  '/manifest.json',
  '/icon.svg',
];

// ===== 설치: 앱 셸 캐싱 =====
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(SHELL_URLS).catch(() => {
        // 일부 URL 캐싱 실패해도 계속 진행
      });
    }).then(() => self.skipWaiting())
  );
});

// ===== 활성화: 이전 캐시 정리 =====
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

// ===== 요청 처리 =====
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Vite HMR, 외부 리소스, 카메라 API는 그대로 통과
  if (
    url.pathname.startsWith('/@') ||
    url.pathname.startsWith('/node_modules') ||
    url.origin !== self.location.origin ||
    request.method !== 'GET'
  ) {
    return;
  }

  // 네비게이션(페이지 로드): 네트워크 우선 → 캐시 폴백
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          return response;
        })
        .catch(() => caches.match('/'))
    );
    return;
  }

  // JS/CSS/이미지: 캐시 우선 → 네트워크
  if (
    url.pathname.match(/\.(js|css|svg|png|jpg|webp|woff2?)$/)
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return response;
        });
      })
    );
  }
});
