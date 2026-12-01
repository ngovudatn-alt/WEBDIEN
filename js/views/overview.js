// Màn hình Tổng quan: số đo lớn, đồng hồ, điện năng (trống số công tơ), biểu đồ trực tiếp, sự kiện gần đây.
import { CONFIG } from "../../config.js";
import { h, $, fmt, fmtVnd, autoDigits, isNum, ago, fmtTime, fmtDate } from "../util.js";
import { icon, countTo, Gauge, Odometer } from "../widgets.js";
import { store, ALARM_BITS, EVENT_TYPES, LEVELS } from "../state.js";
import { levelOf, LEVEL_TEXT, PF_TEXT, statusChips } from "../status.js";
import { energySnapshot } from "../energy.js";
import { monthlyCost, currentTier } from "../tariff.js";
import { makeChart } from "../charts.js";
import * as hist from "../history.js";

const D = CONFIG.DISPLAY;
let root, els = {}, gU, odo, chart, mounted = false, visible = false;
let dayMin = null, dayMax = null;

function meterCard(cls, key, label, unit, colorVar, extra = []) {
  const valB = h("b", { class: "skel" }, "000,0");
  const lvl = h("span", { class: "lvl", hidden: true });
  const stale = h("span", { class: "stale-tag", hidden: true }, "Dữ liệu cũ");
  const card = h("article", { class: `card meter ${cls}`, "aria-label": label },
    h("div", { class: "lbl" }, colorVar ? h("span", { class: "sw", style: `background:var(${colorVar})` }) : null, label, stale, lvl),
    h("div", { class: "val" }, valB, h("span", {}, unit)),
    ...extra);
  els[key] = { card, valB, lvl, stale };
  return card;
}

function build() {
  // Thanh trạng thái (chỉ hiện trên điện thoại/máy tính bảng)
  els.strip = h("div", { class: "status-strip", role: "status" });
  els.alarms = h("div", { class: "alarm-row", "aria-live": "polite" });

  // Điện áp: số lớn + đồng hồ cung
  gU = new Gauge({ min: 180, max: 260, label: "Đồng hồ điện áp" });
  els.uMinMax = h("div", { class: "minmax" }, h("span", {}, "Thấp nhất hôm nay ", h("b", { class: "num" }, "–")), h("span", {}, "Cao nhất ", h("b", { class: "num" }, "–")));
  const uCard = meterCard("m-u big", "u", "Điện áp", "V", "--s-u");
  uCard.append(h("div", { class: "meter-body" }, gU.el, els.uMinMax));

  // Dòng điện và công suất: thanh so với ngưỡng thiết bị
  els.iBar = h("div", { class: "hbar" }, h("i"), h("span", { class: "mark", style: "left:calc(80% - 1px)" }));
  els.iSub = h("div", { class: "sub" }, "Ngưỡng –");
  const iCard = meterCard("m-i", "i", "Dòng điện", "A", "--s-i", [els.iBar, els.iSub]);
  els.pBar = h("div", { class: "hbar" }, h("i"), h("span", { class: "mark", style: "left:calc(80% - 1px)" }));
  els.pSub = h("div", { class: "sub" }, "Ngưỡng –");
  const pCard = meterCard("m-p", "p", "Công suất", "W", "--s-p", [els.pBar, els.pSub]);

  // Tần số, hệ số công suất
  els.fSub = h("div", { class: "sub" }, `Chuẩn ${D.F_NOMINAL} Hz`);
  const fCard = meterCard("m-f", "f", "Tần số", "Hz", null, [els.fSub]);
  els.pfBar = h("div", { class: "hbar" }, h("i"));
  const pfCard = meterCard("m-pf", "pf", "Cos φ", "", null, [els.pfBar, h("div", { class: "sub" }, "Hệ số công suất")]);

  // S và Q
  const sB = h("b", { class: "skel" }, "00,0"), qB = h("b", { class: "skel" }, "00,0");
  els.s = { valB: sB }; els.q = { valB: qB };
  const sqCard = h("article", { class: "card m-sq" },
    h("div", { class: "card-h" }, h("h3", {}, "Công suất biểu kiến và phản kháng")),
    h("div", { class: "pair" },
      h("div", { class: "meter" }, h("div", { class: "lbl" }, "Biểu kiến S"), h("div", { class: "val" }, sB, h("span", {}, "VA"))),
      h("div", { class: "meter" }, h("div", { class: "lbl" }, "Phản kháng Q"), h("div", { class: "val" }, qB, h("span", {}, "VAr")))),
    els.onLine = h("div", { class: "sub faint", style: "margin-top:10px" }, ""));

  // Điện năng
  odo = new Odometer(6, 2);
  const stat = (k, cls = "") => {
    const v = h("div", { class: "v" }, "–"), s = h("div", { class: "s" });
    return { box: h("div", { class: `e-stat ${cls}` }, h("div", { class: "k" }, k), v, s), v, s };
  };
  els.eToday = stat("Hôm nay");
  els.eMonth = stat("Tháng này");
  els.eCost = stat("Tiền điện tháng này", "accent");
  els.eFc = stat("Dự báo cả tháng");
  els.tierLine = h("div", { class: "tier-line" }, "–");
  els.tierTrack = h("div", { class: "tier-track", "aria-hidden": "true" }, ...CONFIG.TARIFF.TIERS.map(() => h("i", {}, h("b"))));
  const eCard = h("article", { class: "card m-energy" },
    h("div", { class: "card-h" }, h("span", { class: "ic" }, icon("bolt")), h("h2", {}, "Điện năng"), h("span", { class: "sp" })),
    h("div", { class: "energy-top" },
      h("div", { class: "odo-wrap" }, h("div", { class: "odo-cap" }, "Chỉ số công tơ"), odo.el),
      h("div", { class: "e-stats" }, els.eToday.box, els.eMonth.box, els.eCost.box, els.eFc.box),
      h("div", {}, els.tierLine, els.tierTrack),
      els.eNote = h("p", { class: "sub faint", style: "font-size:12px" }, "")));

  // Biểu đồ công suất trực tiếp
  els.liveBox = h("div", { class: "chart-box mid" });
  els.liveRead = h("div", { class: "chart-readout" });
  const liveCard = h("article", { class: "card m-live" },
    h("div", { class: "card-h" }, h("span", { class: "ic" }, icon("chart")), h("h2", {}, "Công suất 5 phút qua"), h("span", { class: "sp" }),
      h("a", { class: "btn sm ghost", href: "#/charts" }, "Xem thêm")),
    els.liveRead, els.liveBox);

  // Sự kiện gần đây
  els.evList = h("div", { class: "ev-list" }, h("div", { class: "empty" }, "Chưa có sự kiện nào."));
  const evCard = h("article", { class: "card m-events" },
    h("div", { class: "card-h" }, h("span", { class: "ic" }, icon("list")), h("h2", {}, "Sự kiện gần đây"), h("span", { class: "sp" }),
      h("a", { class: "btn sm ghost", href: "#/log" }, "Tất cả")),
    els.evList);

  root.append(h("div", { class: "ov-grid" },
    h("div", { class: "ov-status" }, els.strip),
    els.alarmsWrap = h("div", { class: "m-alarms", hidden: true }, els.alarms),
    uCard, iCard, pCard, eCard, fCard, pfCard, sqCard, liveCard, evCard));
}

function setMeter(key, v, digits, level, levelText = LEVEL_TEXT) {
  const m = els[key]; if (!m) return;
  m.valB.classList.remove("skel");
  countTo(m.valB, v, digits);
  if (m.lvl) {
    m.lvl.hidden = !level;
    m.lvl.className = `lvl ${level}`;
    m.lvl.textContent = levelText[level] || "";
  }
}

function setBar(bar, ratio, cls, markRatio) {
  bar.className = `hbar ${cls || ""}`;
  bar.firstChild.style.width = `${Math.max(0, Math.min(1, ratio || 0)) * 100}%`;
  const mk = bar.querySelector(".mark");
  if (mk) mk.style.left = `calc(${(markRatio ?? 0) * 100}% - 1px)`;
}

function updateScale() {
  const th = store.thresholds, tol = D.U_NOMINAL * D.U_TOL_PCT / 100;
  const lo = Math.min(180, th.uv - 10), hi = Math.max(260, th.ov + 10);
  const ticks = []; for (let t = Math.ceil(lo / 20) * 20; t <= hi; t += 20) ticks.push(t);
  gU.setScale({ min: lo, max: hi, ticks, bands: [
    { from: lo, to: th.uv, cls: "bad" }, { from: th.uv, to: D.U_NOMINAL - tol, cls: "warn" },
    { from: D.U_NOMINAL - tol, to: D.U_NOMINAL + tol, cls: "ok" }, { from: D.U_NOMINAL + tol, to: th.ov, cls: "warn" }, { from: th.ov, to: hi, cls: "bad" },
  ] });
  els.iSub.textContent = `Ngưỡng quá dòng ${fmt(th.oc, th.oc < 10 ? 1 : 0)} A`;
  els.pSub.textContent = `Ngưỡng quá công suất ${fmt(th.op, 0)} W`;
}

function renderTel(t) {
  if (!t) return;
  const th = store.thresholds;
  const unreliable = !!t.err || !store.fresh;
  for (const k of ["u", "i", "p", "f", "pf"]) {
    els[k].card.classList.toggle("stale", unreliable);
    els[k].stale.hidden = !unreliable;
    els[k].stale.textContent = t.err ? "Mất tín hiệu" : "Dữ liệu cũ";
  }
  setMeter("u", t.u, 1, levelOf("u", t.u));
  gU.set(t.u, levelOf("u", t.u));
  setMeter("i", t.i, autoDigits(t.i, "i"), levelOf("i", t.i));
  setBar(els.iBar, t.i / (th.oc * 1.25), levelOf("i", t.i), 0.8);
  setMeter("p", t.p, autoDigits(t.p, "p"), levelOf("p", t.p));
  setBar(els.pBar, t.p / (th.op * 1.25), levelOf("p", t.p), 0.8);
  setMeter("f", t.f, 1, levelOf("f", t.f));
  const df = isNum(t.f) ? t.f - D.F_NOMINAL : null;
  els.fSub.textContent = isNum(df) ? `Lệch ${df >= 0 ? "+" : ""}${fmt(df, 1)} Hz so với ${D.F_NOMINAL} Hz` : `Chuẩn ${D.F_NOMINAL} Hz`;
  setMeter("pf", t.pf, 2, (t.p ?? 0) < 20 ? "" : levelOf("pf", t.pf), PF_TEXT);
  setBar(els.pfBar, t.pf, levelOf("pf", t.pf));
  for (const k of ["s", "q"]) { els[k].valB.classList.remove("skel"); countTo(els[k].valB, t[k], autoDigits(t[k], "p")); }
  els.onLine.textContent = t.on ? "" : "Thiết bị đang ở chế độ chờ";
  if (isNum(t.e)) odo.set(t.e);

  // Min/max hôm nay (kết hợp dữ liệu 24 giờ đã lưu và giá trị trực tiếp)
  if (isNum(t.u) && !t.err) { dayMin = Math.min(dayMin ?? t.u, t.u); dayMax = Math.max(dayMax ?? t.u, t.u); }
  const [a, b] = els.uMinMax.querySelectorAll("b");
  a.textContent = isNum(dayMin) ? fmt(dayMin, 1) + " V" : "–";
  b.textContent = isNum(dayMax) ? fmt(dayMax, 1) + " V" : "–";

  // Cảnh báo đang hoạt động
  const act = ALARM_BITS.filter((x) => (t.alarm || 0) & x.bit);
  if (t.err) act.unshift({ label: "Mất tín hiệu cảm biến" });
  els.alarmsWrap.hidden = !act.length;
  els.alarms.replaceChildren(...act.map((x) => h("span", { class: "a-chip" }, icon("alert"), x.label)));
  renderEnergy();
}

function renderEnergy() {
  const en = energySnapshot();
  const fc = forecastMonth(en);
  const cost = monthlyCost(en.month);
  const kwh = (v) => [fmt(v, v < 10 ? 2 : 1), h("small", {}, "kWh")];
  els.eToday.v.replaceChildren(...kwh(en.today));
  els.eToday.s.textContent = `≈ ${fmtVnd(monthlyCost(en.month).total - monthlyCost(Math.max(0, en.month - en.today)).total)}`;
  els.eMonth.v.replaceChildren(...kwh(en.month));
  els.eMonth.s.textContent = `${en.keys.dayOfMonth}/${en.keys.daysInMonth} ngày`;
  els.eCost.v.textContent = fmtVnd(cost.total);
  els.eCost.s.textContent = `Đã gồm VAT ${Math.round(CONFIG.TARIFF.VAT_RATE * 100)}%`;
  els.eFc.v.replaceChildren(...kwh(fc));
  els.eFc.s.textContent = `≈ ${fmtVnd(monthlyCost(fc).total)}`;
  const tier = currentTier(en.month);
  if (tier) {
    els.tierLine.textContent = `Đang ở bậc ${tier.index}: ${fmt(tier.price, 0)} đ/kWh${tier.to ? `, còn ${fmt(tier.to - en.month, 1)} kWh tới bậc ${tier.index + 1}` : ""}`;
    let prev = 0;
    CONFIG.TARIFF.TIERS.forEach((x, k) => {
      const cap = (x.upTo ?? prev + 300) - prev;
      els.tierTrack.children[k].firstChild.style.width = `${Math.max(0, Math.min(1, (en.month - prev) / cap)) * 100}%`;
      prev = x.upTo ?? prev;
    });
  }
  els.eNote.textContent = en.since ? `Bắt đầu ghi từ ${fmtDate(en.since)}` : "";
}

/** Dự báo nhanh cho tổng quan: tháng này + trung bình ngày × số ngày còn lại */
function forecastMonth(en) {
  const past = Object.entries(en.daily).filter(([d]) => d < en.keys.day).slice(-7).map(([, v]) => v);
  const frac = Math.max(0.05, (en.keys.hour + 1) / 24);
  const todayFull = en.today / frac;
  const avg = past.length ? past.reduce((a, b) => a + b, 0) / past.length : todayFull;
  return en.month - en.today + Math.max(en.today, todayFull) + avg * (en.keys.daysInMonth - en.keys.dayOfMonth);
}

function renderEvents(list) {
  if (!list.length) return;
  els.evList.replaceChildren(...list.slice(0, 6).map(evRow));
}
export function evRow(e) {
  const ic = e.level === "info" ? (e.type.endsWith("_ok") || e.type === "device_online" ? "check" : "info") : "alert";
  const v = isNum(e.value) ? (e.type.includes("voltage") ? ` (${fmt(e.value, 1)} V)` : e.type === "over_current" ? ` (${fmt(e.value, 2)} A)` : e.type === "over_power" ? ` (${fmt(e.value, 0)} W)` : ` (${e.value})`) : "";
  return h("div", { class: "ev" },
    h("span", { class: `ico ${e.level}` }, icon(ic)),
    h("div", {}, h("div", { class: "t" }, (EVENT_TYPES[e.type] || e.type) + v), h("div", { class: "d" }, LEVELS[e.level])),
    h("div", { class: "w" }, fmtTime(e.ts), h("br"), ago(e.ts)));
}

let lastLive = 0;
function renderLive(force = false) {
  if (!chart || !visible) return;
  if (!force && performance.now() - lastLive < 900) return;
  lastLive = performance.now();
  const L = store.live, n = L.t.length, from = Date.now() / 1000 - 300;
  let k = 0; while (k < n && L.t[k] < from) k++;
  chart.setData([L.t.slice(k), L.p.slice(k)]);
  const ps = L.p.slice(k).filter(isNum);
  els.liveRead.replaceChildren(...(ps.length ? [
    h("span", {}, "Trung bình ", h("b", {}, fmt(ps.reduce((a, b) => a + b, 0) / ps.length, 1)), " W"),
    h("span", {}, "Cao nhất ", h("b", {}, fmt(Math.max(...ps), 1)), " W"),
    h("span", {}, "Thấp nhất ", h("b", {}, fmt(Math.min(...ps), 1)), " W"),
  ] : [h("span", {}, "Đang chờ số liệu…")]));
}

export const overview = {
  async mount(el) {
    root = el; build(); mounted = true;
    updateScale();
    chart = makeChart(els.liveBox, { kind: "line", colorVar: "--s-p", unit: "W", digits: 1, label: "Công suất", timeFmt: "time", yMin: 0 });
    // Nạp biểu đồ 5 phút từ lịch sử nếu RAM còn trống (vừa mở trang)
    if (!store.live.t.length) {
      const rows = await hist.rawSince(Date.now() - 300_000);
      for (const r of rows) { store.live.t.push(r.ts / 1000); for (const k of ["u", "i", "p", "f", "pf"]) store.live[k].push(r[k] ?? null); }
    }
    const s = await hist.stats(startOfDay());
    if (s.u) { dayMin = s.u.min; dayMax = s.u.max; }
    renderEvents(await hist.getEvents(6));
    store.on("telemetry", (t) => { if (visible) { renderTel(t); renderLive(); } });
    store.on("settings", () => { updateScale(); if (store.tel) renderTel(store.tel); });
    store.on("event", async () => renderEvents(await hist.getEvents(6)));
    store.on("tick", () => { if (visible) { els.strip.replaceChildren(...statusChips()); if (store.tel) renderTel(store.tel); } });
    renderEnergy();
  },
  show() { visible = true; if (mounted) { els.strip.replaceChildren(...statusChips()); if (store.tel) renderTel(store.tel); renderLive(true); } },
  hide() { visible = false; },
};

function startOfDay() {
  const now = Date.now();
  const k = new Intl.DateTimeFormat("en-CA", { timeZone: CONFIG.TIMEZONE, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).formatToParts(now);
  const p = Object.fromEntries(k.map((x) => [x.type, +x.value]));
  return now - ((p.hour % 24) * 3600 + p.minute * 60 + p.second) * 1000;
}
