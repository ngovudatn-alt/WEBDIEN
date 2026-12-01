// Màn hình Cài đặt (của web): giao diện, âm báo, thông báo, kết nối, biểu giá, cài app.
import { CONFIG } from "../../config.js";
import { h, fmt, ls, resetText, fmtDuration } from "../util.js";
import { icon, switchEl, toast, beep } from "../widgets.js";
import { store } from "../state.js";
import { CONN_TEXT } from "../status.js";
import { applyTheme, getTheme } from "../theme.js";

let root, visible = false, installEvt = null;
const els = {};
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvt = e; if (els.install) els.install.hidden = false; });

function build() {
  // Giao diện
  const themeSeg = h("div", { class: "seg", role: "group", "aria-label": "Chọn giao diện" });
  for (const [k, lab, ic] of [["auto", "Tự động", "auto"], ["light", "Sáng", "sun"], ["dark", "Tối", "moon"]])
    themeSeg.append(h("button", { type: "button", "data-k": k, "aria-pressed": String(getTheme() === k), onclick: () => { applyTheme(k); sync(); } }, icon(ic), " ", lab));
  els.themeSeg = themeSeg;

  const sound = switchEl({ label: "Âm báo khi có cảnh báo", onchange: (v) => { ls.set("pm01.sound", v); sound.set(v); if (v) beep("info"); } });
  sound.set(ls.get("pm01.sound", true));
  const notif = switchEl({ label: "Thông báo", onchange: async (v) => {
    if (v && "Notification" in window) {
      const p = await Notification.requestPermission();
      if (p !== "granted") { toast({ title: "Trình duyệt chưa cho phép thông báo", level: "warn" }); v = false; }
    }
    ls.set("pm01.notify", v); notif.set(v);
  } });
  notif.set(ls.get("pm01.notify", false) && "Notification" in window && Notification.permission === "granted");
  if (!("Notification" in window)) notif.disabled(true);

  els.install = h("button", { class: "btn primary", hidden: !installEvt, onclick: async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; els.install.hidden = true; } }, icon("download"), "Cài ứng dụng");
  const uiCard = h("article", { class: "card" },
    h("div", { class: "card-h" }, h("h2", {}, "Giao diện và thông báo")),
    h("div", { class: "stack", style: "gap:14px" },
      themeSeg,
      h("div", { class: "ctl-item" }, h("span", { class: "big-ic" }, icon("bell")), h("div", { class: "txt" }, h("b", {}, "Âm báo"), h("span", {}, "Phát tiếng khi có cảnh báo hoặc thiết bị mất kết nối")), sound.el),
      h("div", { class: "ctl-item" }, h("span", { class: "big-ic" }, icon("info")), h("div", { class: "txt" }, h("b", {}, "Thông báo"), h("span", {}, "Báo cả khi ứng dụng đang chạy nền")), notif.el),
      h("div", { class: "row wrap" }, els.install, h("span", { class: "faint", style: "font-size:13px" }, "Trên iPhone: bấm Chia sẻ rồi chọn Thêm vào MH chính. Trên Android: mở menu ⋮ rồi chọn Cài đặt ứng dụng."))));

  // Kết nối
  els.conn = h("dl", { class: "kv" });
  const connCard = h("article", { class: "card" }, h("div", { class: "card-h" }, h("h2", {}, "Kết nối")), els.conn,
    h("div", { class: "row wrap", style: "margin-top:14px" },
      store.mode === "demo"
        ? h("a", { class: "btn", href: location.pathname }, "Thoát chế độ xem thử")
        : h("a", { class: "btn", href: "?demo=1" }, "Xem thử với dữ liệu mẫu")));

  // Thiết bị
  els.dev = h("dl", { class: "kv" });
  const devCard = h("article", { class: "card" }, h("div", { class: "card-h" }, h("h2", {}, "Thiết bị")), els.dev);

  // Biểu giá
  const T = CONFIG.TARIFF;
  let prev = 0;
  const tierRows = T.TIERS.map((t, k) => { const r = h("tr", {}, h("td", {}, `Bậc ${k + 1}`), h("td", {}, t.upTo ? `${prev + (k ? 1 : 0)}–${t.upTo} kWh` : `Từ ${prev + 1} kWh`), h("td", { class: "r" }, fmt(t.price, 0))); prev = t.upTo ?? prev; return r; });
  const tariffCard = h("article", { class: "card" }, h("div", { class: "card-h" }, h("h2", {}, "Biểu giá điện sinh hoạt")),
    h("table", { class: "tbl" }, h("thead", {}, h("tr", {}, h("th", {}, "Bậc"), h("th", {}, "Mức dùng/tháng"), h("th", { class: "r" }, "đ/kWh"))), h("tbody", {}, ...tierRows)),
    h("p", { class: "chart-help" }, `Áp dụng từ ${T.EFFECTIVE}. Giá trong bảng chưa gồm VAT; tiền điện trong ứng dụng đã cộng VAT ${Math.round(T.VAT_RATE * 100)}%.`));

  root.append(h("div", { class: "set-grid" }, uiCard, connCard, devCard, tariffCard),
    h("footer", { class: "about" },
      h("img", { src: "img/logo-utt.png", width: 886, height: 120, alt: "Trường Đại học Công nghệ Giao thông vận tải" }),
      h("p", {}, `Phiên bản ${CONFIG.APP_VERSION}`)));
}

function sync() {
  for (const b of els.themeSeg.children) b.setAttribute("aria-pressed", String(b.dataset.k === getTheme()));
  const c = store.conn;
  const kv = (dl, rows) => dl.replaceChildren(...rows.flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v ?? "–")]));
  kv(els.conn, [
    ["Nguồn số liệu", store.mode === "demo" ? "Dữ liệu mẫu" : "Thiết bị thật"],
    ["Trạng thái", CONN_TEXT[c.state] || c.state],
    ...(c.error ? [["Lỗi gần nhất", c.error]] : []),
    ["Máy chủ", store.mode === "demo" ? "–" : CONFIG.MQTT.URL.replace(/^wss:\/\//, "").replace(/:\d+\/mqtt$/, "")],
    ["Tài khoản", store.mode === "demo" ? "–" : CONFIG.MQTT.USERNAME || "–"],
  ]);
  const s = store.status, t = store.tel;
  kv(els.dev, [
    ["Tên", CONFIG.DEVICE_NAME],
    ["Trạng thái", s?.state === "online" ? "Đang hoạt động" : s?.state === "offline" ? "Mất kết nối" : "–"],
    ["Firmware", s?.fw], ["Địa chỉ IP", s?.ip], ["WiFi", s?.ssid], ["RSSI", (t?.rssi ?? s?.rssi) != null ? `${t?.rssi ?? s?.rssi} dBm` : null],
    ["Lý do khởi động", resetText(s?.reset)], ["Số lần khởi động", s?.boot],
    ["Thời gian chạy", t?.up != null ? fmtDuration(t.up) : null], ["Bộ nhớ trống", t?.heap != null ? `${fmt(t.heap / 1024, 1)} KB` : null],
  ]);
}

export const settingsView = {
  mount(el) { root = el; build(); store.on("status", () => visible && sync()); store.on("conn", () => visible && sync()); store.on("tick", () => visible && sync()); sync(); },
  show() { visible = true; sync(); },
  hide() { visible = false; },
};
