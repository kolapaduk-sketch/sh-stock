// SH STOCK 서비스워커 — 앱 화면은 캐시해 빠르게 열고, 데이터는 항상 최신본을 먼저 시도(실패 시 마지막 캐시로 오프라인 표시)
const CACHE = "sh-stock-v12";
const SHELL = ["./", "index.html", "styles.css", "engine.js", "app.js", "live-config.js", "live-quotes.js",
  "desk-today.js", "desk-consult.js", "desk-scenario.js", "desk-monitor.js", "index-alerts.js", "manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png"];
const DATA = /\/(data|news|verify)\.js$/;

self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener("activate", e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())
));

const alertPage = new URL("./#index-alerts", self.location.href).href;
self.addEventListener("push", event => {
  let alert;
  try { alert = event.data?.json(); } catch { return; }
  if (typeof alert?.title !== "string" || typeof alert?.body !== "string") return;
  event.waitUntil(self.registration.showNotification(alert.title, {
    body: alert.body,
    tag: alert.tag,
    icon: new URL("icons/icon-192.png", self.location.href).href,
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(clients.matchAll({ type: "window" }).then(async windows => {
    const app = windows.find(client => client.url.startsWith(self.registration.scope));
    if (!app) return clients.openWindow(alertPage);
    const page = await app.navigate(alertPage);
    return page?.focus() || clients.openWindow(alertPage);
  }));
});

self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  if (url.pathname.includes("/api/")) return;  // 실시간 시세는 캐시하지 않음
  if (url.pathname.endsWith("/data.js") && url.searchParams.has("refresh")) return;
  const key = url.origin + url.pathname;  // 캐시 우회용 ?t= 파라미터 무시
  // 데이터·앱 코드: 네트워크 우선 → 실패 시 캐시
  e.respondWith(
    fetch(e.request).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(key, copy)); }
      return res;
    }).catch(() => caches.match(key).then(r => r || caches.match(url.pathname.endsWith("/") ? "index.html" : key)))
  );
});
