// Tiện ích dùng chung: định dạng số, thời gian, DOM, phát sự kiện.
import { CONFIG } from "../config.js";

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const isNum = (v) => typeof v === "number" && Number.isFinite(v);

/** Tạo phần tử nhanh: h("div", {class:"x"}, "nội dung") */
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (k === "html") el.innerHTML = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

/** Bộ phát sự kiện tối giản */
export class Emitter {
  #m = new Map();
  on(ev, fn) { (this.#m.get(ev) || this.#m.set(ev, new Set()).get(ev)).add(fn); return () => this.off(ev, fn); }
  off(ev, fn) { this.#m.get(ev)?.delete(fn); }
  emit(ev, ...a) { this.#m.get(ev)?.forEach((fn) => { try { fn(...a); } catch (e) { console.error(e); } }); }
}

// ---- Định dạng số theo kiểu Việt Nam (dấu phẩy thập phân) ----
const nfCache = new Map();
export function fmt(v, digits = 1) {
  if (!isNum(v)) return "–";
  const key = digits;
  if (!nfCache.has(key)) nfCache.set(key, new Intl.NumberFormat(CONFIG.LOCALE, { minimumFractionDigits: digits, maximumFractionDigits: digits }));
  return nfCache.get(key).format(v);
}
export const fmtInt = (v) => (isNum(v) ? new Intl.NumberFormat(CONFIG.LOCALE).format(Math.round(v)) : "–");
export const fmtVnd = (v) => (isNum(v) ? fmtInt(v) + " đ" : "–");

/** Chọn số chữ số thập phân hợp lý cho dòng/công suất nhỏ */
export function autoDigits(v, kind) {
  if (!isNum(v)) return 1;
  const a = Math.abs(v);
  if (kind === "i") return a < 1 ? 3 : a < 10 ? 2 : 1;
  if (kind === "p") return a < 100 ? 1 : 0;
  if (kind === "e") return a < 10 ? 3 : a < 1000 ? 2 : 1;
  return 1;
}

// ---- Thời gian ----
const tz = CONFIG.TIMEZONE;
const dtf = {
  time: new Intl.DateTimeFormat(CONFIG.LOCALE, { timeZone: tz, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }),
  hm: new Intl.DateTimeFormat(CONFIG.LOCALE, { timeZone: tz, hour: "2-digit", minute: "2-digit", hour12: false }),
  date: new Intl.DateTimeFormat(CONFIG.LOCALE, { timeZone: tz, day: "2-digit", month: "2-digit", year: "numeric" }),
  dm: new Intl.DateTimeFormat(CONFIG.LOCALE, { timeZone: tz, day: "2-digit", month: "2-digit" }),
  parts: new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false }),
};
export const fmtTime = (ms) => dtf.time.format(ms);
export const fmtHM = (ms) => dtf.hm.format(ms);
const dmy = (ms) => Object.fromEntries(dtf.date.formatToParts(ms).map((x) => [x.type, x.value]));
export const fmtDate = (ms) => { const p = dmy(ms); return `${p.day}/${p.month}/${p.year}`; };
export const fmtDM = (ms) => { const p = dmy(ms); return `${p.day}/${p.month}`; };
export const fmtDateTime = (ms) => `${fmtDate(ms)} ${dtf.time.format(ms)}`;

/** Khóa ngày/tháng theo múi giờ cấu hình: {day:"2026-11-24", month:"2026-11", hour, daysInMonth, dayOfMonth} */
export function calKeys(ms = Date.now()) {
  const p = Object.fromEntries(dtf.parts.formatToParts(ms).map((x) => [x.type, x.value]));
  const y = +p.year, m = +p.month, d = +p.day;
  return {
    day: `${p.year}-${p.month}-${p.day}`,
    month: `${p.year}-${p.month}`,
    hour: +p.hour % 24,
    dayOfMonth: d,
    daysInMonth: new Date(Date.UTC(y, m, 0)).getUTCDate(),
  };
}

/** "5 giây trước", "3 phút trước"… */
export function ago(ms) {
  if (!isNum(ms)) return "chưa có";
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 3) return "vừa xong";
  if (s < 60) return `${s} giây trước`;
  if (s < 3600) return `${Math.floor(s / 60)} phút trước`;
  if (s < 86400) return `${Math.floor(s / 3600)} giờ trước`;
  return `${Math.floor(s / 86400)} ngày trước`;
}

export function fmtDuration(sec) {
  if (!isNum(sec)) return "–";
  sec = Math.floor(sec);
  const d = Math.floor(sec / 86400), hh = Math.floor((sec % 86400) / 3600), mm = Math.floor((sec % 3600) / 60);
  if (d) return `${d} ngày ${hh} giờ`;
  if (hh) return `${hh} giờ ${mm} phút`;
  if (mm) return `${mm} phút ${sec % 60} giây`;
  return `${sec} giây`;
}

export const shortId = () => Math.random().toString(36).slice(2, 8);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const prefersReducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Chất lượng sóng WiFi từ RSSI */
export function rssiInfo(rssi) {
  if (!isNum(rssi)) return { bars: 0, text: "–" };
  if (rssi >= -55) return { bars: 4, text: "Rất mạnh" };
  if (rssi >= -67) return { bars: 3, text: "Tốt" };
  if (rssi >= -78) return { bars: 2, text: "Trung bình" };
  return { bars: 1, text: "Yếu" };
}

export const RESET_REASONS = {
  poweron: "Cấp nguồn", sw: "Khởi động lại bằng lệnh", panic: "Lỗi phần mềm (panic)", int_wdt: "Watchdog ngắt",
  task_wdt: "Watchdog tác vụ", wdt: "Watchdog", brownout: "Sụt nguồn (brownout)", deepsleep: "Thức từ ngủ sâu",
  ext: "Chân reset ngoài", sdio: "SDIO", unknown: "Không rõ",
};
export const resetText = (r) => (r ? RESET_REASONS[r] || r : "–");

export function download(name, text, type = "text/csv;charset=utf-8") {
  const blob = new Blob([type.startsWith("text/csv") ? "﻿" + text : text], { type });
  const a = h("a", { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/** Lưu/đọc localStorage an toàn (có thể bị chặn ở chế độ riêng tư) */
export const ls = {
  get(k, def = null) { try { const v = localStorage.getItem(k); return v == null ? def : JSON.parse(v); } catch { return def; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
