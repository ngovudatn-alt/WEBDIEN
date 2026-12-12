// Khởi động web: chọn chế độ (MQTT thật / demo), điều hướng, thanh trạng thái, cảnh báo, PWA.
import { CONFIG } from "../config.js";
import { $, $$, h, ago } from "./util.js";
import { icon, toast, beep } from "./widgets.js";
import { store, EVENT_TYPES, LEVELS } from "./state.js";
import * as hist from "./history.js";
import { loadEnergy, save as saveEnergy } from "./energy.js";
import { ai } from "./ai.js";
import { applyTheme, getTheme, nextTheme } from "./theme.js";
import { statusChips, CONN_TEXT, connCls } from "./status.js";
import { overview } from "./views/overview.js";
import { chartsView } from "./views/charts-view.js";
import { logView } from "./views/log-view.js";
import { controlView } from "./views/control-view.js";
import { aiView } from "./views/ai-view.js";
import { settingsView } from "./views/settings-view.js";

const VIEWS = [
  { id: "overview", label: "Tổng quan", short: "Tổng quan", icon: "home", view: overview },
  { id: "charts", label: "Biểu đồ", short: "Biểu đồ", icon: "chart", view: chartsView },
  { id: "log", label: "Nhật ký", short: "Nhật ký", icon: "list", view: logView },
  { id: "control", label: "Điều khiển", short: "Điều khiển", icon: "sliders", view: controlView },
  { id: "ai", label: "Phân tích AI", short: "AI", icon: "ai", view: aiView },
  { id: "settings", label: "Cài đặt", short: "Cài đặt", icon: "gear", view: settingsView, desktopOnly: true },
];
const mounted = new Set();
let current = null, unseenCrit = false;

const isDemo = CONFIG.DEMO_MODE || new URLSearchParams(location.search).get("demo") === "1";

// ------------------------------------------------------------------ điều hướng
function buildNav() {
  const side = $("#sideNav"), bottom = $("#bottomNav");
  for (const v of VIEWS) {
    side.append(h("button", { type: "button", "data-go": v.id }, icon(v.icon), v.label));
    if (!v.desktopOnly) bottom.append(h("button", { type: "button", "data-go": v.id, "aria-label": v.label }, icon(v.icon), h("span", {}, v.short)));
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-go]");
    if (b) { e.preventDefault(); location.hash = "#/" + b.dataset.go; }
  });
  $("#settingsBtn").addEventListener("click", () => (location.hash = "#/settings"));
  addEventListener("hashchange", route);
}

async function route() {
  const id = (location.hash.match(/^#\/(\w+)/) || [])[1] || "overview";
  const v = VIEWS.find((x) => x.id === id) || VIEWS[0];
  if (current === v) return;
  const prevIdx = current ? VIEWS.indexOf(current) : 0;
  current?.view.hide?.();
  for (const sec of $$(".view")) { sec.hidden = sec.dataset.view !== v.id; sec.classList.remove("enter", "enter-l"); }
  const sec = $(`.view[data-view="${v.id}"]`);
  void sec.offsetWidth;
  sec.classList.add(VIEWS.indexOf(v) >= prevIdx ? "enter" : "enter-l");
  current = v;
  $("#viewTitle").textContent = v.label;
  document.title = `${v.label} – ${CONFIG.DEVICE_NAME}`;
  for (const b of $$("[data-go]")) b.removeAttribute("aria-current");
  for (const b of $$(`[data-go="${v.id}"]`)) b.setAttribute("aria-current", "page");
  if (!mounted.has(v.id)) { mounted.add(v.id); await v.view.mount(sec); }
  v.view.show?.();
  if (v.id === "log") { unseenCrit = false; renderDots(); }
  scrollTo({ top: 0 });
}

/** Vuốt ngang để chuyển màn hình trên điện thoại */
function enableSwipe() {
  const order = VIEWS.filter((v) => !v.desktopOnly).map((v) => v.id);
  let x0 = 0, y0 = 0, t0 = 0, ok = false;
  const main = $("#main");
  main.addEventListener("touchstart", (e) => {
    const t = e.touches[0];
    ok = e.touches.length === 1 && !e.target.closest("[data-noswipe], input, select, textarea, .seg, .tbl-wrap, .status-strip");
    x0 = t.clientX; y0 = t.clientY; t0 = Date.now();
  }, { passive: true });
  main.addEventListener("touchend", (e) => {
    if (!ok || innerWidth >= 1024) return;
    const t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0;
    if (Math.abs(dx) < 70 || Math.abs(dy) > Math.abs(dx) * 0.6 || Date.now() - t0 > 600) return;
    const i = order.indexOf(current?.id);
    if (i < 0) return;
    const j = dx < 0 ? Math.min(order.length - 1, i + 1) : Math.max(0, i - 1);
    if (j !== i) location.hash = "#/" + order[j];
  }, { passive: true });
}

// ------------------------------------------------------------------ trạng thái chung
function renderTop() {
  $("#topChips").replaceChildren(...statusChips());
  const s = store.deviceState;
  const line = s === "online" ? `Cập nhật ${ago(store.telRx)}` : s === "stale" ? `Cập nhật lần cuối ${store.telRx ? ago(store.telRx) : "–"}` : s === "offline" ? "Thiết bị mất kết nối" : "Đang chờ thiết bị…";
  $("#deviceLine").replaceChildren(h("span", { class: "dn" }, CONFIG.DEVICE_NAME + ". "), line);
  const c = store.conn;
  const wc = $("#sideConn");
  wc.className = `web-conn ${connCls(c.state)}`;
  wc.replaceChildren(h("span", { class: "led" }), h("span", {}, CONN_TEXT[c.state] || c.state));
  renderBanner();
}

function renderBanner() {
  const b = $("#banner"), c = store.conn, s = store.deviceState;
  let msg = null, cls = "";
  if (c.state === "unconfigured") msg = ["Chưa thiết lập kết nối", "Ứng dụng chưa có thông tin máy chủ."];
  else if (c.state !== "connected" && c.state !== "idle") msg = [c.state === "offline" ? "Mất kết nối" : "Đang kết nối", "Đang thử kết nối lại…"], cls = c.state === "offline" ? "" : "warn";
  else if (s === "offline") msg = ["Thiết bị mất kết nối", store.telRx ? `Cập nhật lần cuối ${ago(store.telRx)}.` : ""];
  else if (s === "stale") msg = ["Chưa có số liệu mới", store.telRx ? `Cập nhật lần cuối ${ago(store.telRx)}.` : ""], cls = "warn";
  else if (store.tel?.err) msg = ["Mất tín hiệu cảm biến", "Lưới điện có thể vừa bị ngắt. Số đo đang hiện là giá trị cuối cùng."], cls = "warn";
  b.hidden = !msg;
  if (msg) {
    b.className = `banner ${cls}`;
    b.replaceChildren(icon("alert"), h("div", { class: "grow" }, msg[0], " ", h("small", {}, msg[1])));
    if (c.state === "unconfigured") b.append(h("a", { class: "btn sm", href: "?demo=1" }, "Mở demo"));
  }
}

function renderDots() {
  for (const b of $$('[data-go="log"]')) {
    b.querySelector(".dot")?.remove();
    if (unseenCrit) b.append(h("span", { class: "dot", "aria-label": "Có cảnh báo mới" }));
  }
}

function notify(title, body) {
  try {
    if (document.hidden && JSON.parse(localStorage.getItem("pm01.notify") || "false") && Notification.permission === "granted")
      navigator.serviceWorker?.ready.then((r) => r.showNotification(title, { body, icon: "icons/icon-192.png", tag: "pm01" })).catch(() => new Notification(title, { body }));
  } catch {}
}

function onEvent(e) {
  if (e.level === "info" && e.src !== "web") return;
  if (!e.rx || Date.now() - e.rx > 15000) return;
  const title = EVENT_TYPES[e.type] || e.type;
  const val = e.value != null ? `Giá trị đo: ${e.value}` : "";
  toast({ title, text: val, level: e.level === "crit" ? "crit" : e.level === "warn" ? "warn" : "info", timeout: e.level === "crit" ? 9000 : 6000 });
  if (e.level !== "info") { beep(e.level); notify(title, val); }
  if (e.level === "crit" && current?.id !== "log") { unseenCrit = true; renderDots(); }
}

// ------------------------------------------------------------------ khởi động
async function boot() {
  applyTheme(getTheme());
  $("#themeBtn").addEventListener("click", nextTheme);
  $("#brandName").textContent = CONFIG.DEVICE_NAME;
  $("#brandSub").textContent = CONFIG.DEVICE_LOCATION || "Giám sát điện năng";
  if (isDemo) { store.mode = "demo"; for (const d of $$(".demo-badge")) d.hidden = false; }

  await hist.openHistory(isDemo ? "pm01-demo" : "pm01-history");
  await loadEnergy();
  await ai.init();

  let transport;
  if (isDemo) {
    const { DemoTransport, demoBackfill } = await import("./demo.js");
    if (await demoBackfill()) await loadEnergy();
    transport = new DemoTransport();
  } else {
    const { MqttTransport } = await import("./mqtt-client.js");
    transport = new MqttTransport();
  }
  store.attach(transport);
  store.on("conn", renderTop);
  store.on("status", (st, prev) => {
    renderTop();
    if (prev && prev !== st.state) beep(st.state === "offline" ? "crit" : "info");
  });
  store.on("event", onEvent);
  store.on("device", (s, prev) => {
    if (prev === "online" && s === "stale") toast({ title: "Chưa có số liệu mới", text: "Thiết bị đã ngừng gửi số liệu.", level: "warn" });
  });

  buildNav();
  enableSwipe();
  await route();
  transport.start();

  // Nhịp 1 giây: cập nhật "cách đây X giây", phát hiện dữ liệu cũ
  setInterval(() => { store.tick(); renderTop(); }, 1000);
  setInterval(() => ai.autoTick(), 60_000);
  setTimeout(() => ai.autoTick(), 20_000);
  setInterval(() => hist.cleanup(), 10 * 60_000);
  setTimeout(() => hist.cleanup(), 15_000);
  addEventListener("pagehide", () => { hist.flushPending(); saveEnergy(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) { hist.flushPending(); saveEnergy(); } });
  renderTop();

  // PWA: service worker (chỉ trên https hoặc localhost)
  if ("serviceWorker" in navigator) {
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) || /^192\.168\.|^10\./.test(location.hostname);
    if (local && !new URLSearchParams(location.search).has("sw")) {
      // Chạy thử trên máy (Live Server, python http.server…): không dùng bộ nhớ đệm để sửa code là thấy ngay.
      // Gỡ service worker cũ nếu có, rồi tải lại 1 lần cho sạch. Muốn thử PWA trên máy thì thêm ?sw=1.
      navigator.serviceWorker.getRegistrations().then(async (regs) => {
        if (!regs.length) return;
        await Promise.all(regs.map((r) => r.unregister()));
        await Promise.all((await caches.keys()).map((k) => caches.delete(k)));
        location.reload();
      });
    } else if (location.protocol === "https:" || local) {
      // Có bản mới (đổi VERSION trong sw.js) → service worker mới tiếp quản thì tải lại trang 1 lần để chạy code mới
      const had = !!navigator.serviceWorker.controller;
      let reloaded = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => { if (had && !reloaded) { reloaded = true; location.reload(); } });
      navigator.serviceWorker.register("sw.js").catch((e) => console.warn("SW lỗi", e));
    }
  }
}

boot().catch((e) => {
  console.error(e);
  document.body.prepend(h("div", { class: "banner" }, icon("alert"), "Không khởi động được trang: " + e.message));
});
