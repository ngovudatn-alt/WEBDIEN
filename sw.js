// Service worker: lưu giao diện vào bộ nhớ đệm để mở nhanh và mở được khi mất mạng.
// Khi sửa code, tăng VERSION để trình duyệt tải bản mới.
const VERSION = "pm01-v1.0.4";
const SHELL = [
  "./", "index.html", "config.js", "manifest.webmanifest", "css/app.css",
  "js/main.js", "js/util.js", "js/state.js", "js/commands.js", "js/history.js", "js/energy.js", "js/tariff.js",
  "js/charts.js", "js/widgets.js", "js/status.js", "js/theme.js", "js/ai.js", "js/crypto.js", "js/mqtt-client.js", "js/demo.js",
  "js/views/overview.js", "js/views/charts-view.js", "js/views/log-view.js", "js/views/control-view.js", "js/views/ai-view.js", "js/views/settings-view.js",
  "vendor/mqtt-5.16.1.esm.js", "vendor/uPlot-1.6.32.esm.js", "vendor/uPlot-1.6.32.min.css",
  "vendor/fonts/be-vietnam-pro-latin-400-normal.woff2", "vendor/fonts/be-vietnam-pro-latin-500-normal.woff2",
  "vendor/fonts/be-vietnam-pro-latin-600-normal.woff2", "vendor/fonts/be-vietnam-pro-latin-700-normal.woff2",
  "vendor/fonts/be-vietnam-pro-vietnamese-400-normal.woff2", "vendor/fonts/be-vietnam-pro-vietnamese-500-normal.woff2",
  "vendor/fonts/be-vietnam-pro-vietnamese-600-normal.woff2", "vendor/fonts/be-vietnam-pro-vietnamese-700-normal.woff2",
  "icons/icon.svg", "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-512.png", "icons/apple-touch-icon.png",
  "img/logo-utt.png", "img/logo-utt-mark.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return; // Gemini, MQTT… đi thẳng ra mạng
  // config.js và trang chính: ưu tiên mạng (để nhận cấu hình mới), mất mạng thì dùng bản lưu
  if (url.pathname.endsWith("/config.js") || req.mode === "navigate") {
    e.respondWith(fetch(req).then((res) => { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); return res; })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match("index.html"))));
    return;
  }
  // Tài nguyên tĩnh: dùng bản lưu, đồng thời cập nhật ngầm
  e.respondWith(caches.match(req).then((cached) => {
    const net = fetch(req).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); } return res; }).catch(() => cached);
    return cached || net;
  }));
});

// Bấm vào thông báo thì mở/đưa trang lên trước
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window" }).then((cs) => (cs[0] ? cs[0].focus() : self.clients.openWindow("./"))));
});
