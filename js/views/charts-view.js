// Màn hình Biểu đồ: chọn đại lượng và khoảng thời gian, zoom bằng kéo chuột, điện năng theo ngày.
import { CONFIG } from "../../config.js";
import { h, fmt, fmtVnd, isNum, calKeys, fmtDM } from "../util.js";
import { icon } from "../widgets.js";
import { store } from "../state.js";
import { makeChart } from "../charts.js";
import * as hist from "../history.js";
import { energySnapshot } from "../energy.js";
import { monthlyCost } from "../tariff.js";

const METRICS = [
  { key: "p", label: "Công suất", unit: "W", color: "--s-p", digits: 1, yMin: 0 },
  { key: "u", label: "Điện áp", unit: "V", color: "--s-u", digits: 1, minSpan: 2 },
  { key: "i", label: "Dòng điện", unit: "A", color: "--s-i", digits: 3, yMin: 0 },
  { key: "f", label: "Tần số", unit: "Hz", color: "--s-u", digits: 2, minSpan: 0.1, axisDigits: 2 },
  { key: "pf", label: "Hệ số công suất", unit: "", color: "--s-i", digits: 2, minSpan: 0.05, axisDigits: 2 },
];
const RANGES = [
  { key: "5m", label: "5 phút", live: true, span: 300 }, { key: "1h", label: "1 giờ", live: true, span: 3600 },
  { key: "24h", label: "24 giờ" }, { key: "7d", label: "7 ngày" }, { key: "30d", label: "30 ngày" },
];

let root, chart, dayChart, metric = METRICS[0], range = RANGES[1], data = null, zoomed = false, visible = false;
const els = {};

function seg(items, cur, onpick, label) {
  const s = h("div", { class: "seg", role: "group", "aria-label": label });
  for (const it of items) s.append(h("button", { type: "button", "aria-pressed": String(it === cur), onclick: () => { for (const b of s.children) b.setAttribute("aria-pressed", "false"); s.children[items.indexOf(it)].setAttribute("aria-pressed", "true"); onpick(it); } }, it.label));
  return s;
}

function build() {
  els.box = h("div", { class: "chart-box tall" });
  els.read = h("div", { class: "chart-readout", "aria-live": "polite" });
  els.reset = h("button", { class: "btn sm", hidden: true, onclick: () => { chart.resetZoom(); setZoom(false); } }, icon("refresh"), "Bỏ phóng to");
  els.title = h("h2", {}, "");
  const main = h("article", { class: "card" },
    h("div", { class: "card-h" }, els.title, h("span", { class: "sp" }), els.reset),
    h("div", { class: "chart-toolbar" }, seg(METRICS, metric, (m) => { metric = m; rebuild(); }, "Chọn đại lượng"), seg(RANGES, range, (r) => { range = r; load(); }, "Chọn khoảng thời gian")),
    els.read, els.box,
    h("p", { class: "chart-help" }, "Kéo ngang để phóng to, nhấp đúp để xem lại toàn bộ. Vùng mờ thể hiện mức thấp nhất và cao nhất."));

  els.dayBox = h("div", { class: "chart-box mid" });
  els.dayTable = h("div", { class: "tbl-wrap", hidden: true });
  els.dayToggle = h("button", { class: "btn sm", onclick: () => { const t = els.dayTable.hidden; els.dayTable.hidden = !t; els.dayBox.hidden = t; els.dayToggle.textContent = t ? "Xem biểu đồ" : "Xem bảng"; } }, "Xem bảng");
  els.daySum = h("div", { class: "chart-readout" });
  const side = h("article", { class: "card" },
    h("div", { class: "card-h" }, h("h2", {}, "Điện năng theo ngày"), h("span", { class: "sp" }), els.dayToggle),
    els.daySum, els.dayBox, els.dayTable,
    h("p", { class: "chart-help" }, "14 ngày gần nhất. Tiền điện tính theo giá bậc thang, đã gồm VAT."));
  root.append(h("div", { class: "charts-grid" }, main, side));
}

function setZoom(z) { zoomed = z; els.reset.hidden = !z; }

function rebuild() {
  chart?.destroy();
  const band = !range.live;
  chart = makeChart(els.box, { kind: band ? "band" : "line", colorVar: metric.color, unit: metric.unit, digits: metric.digits, label: metric.label,
    timeFmt: range.key === "30d" || range.key === "7d" ? "datetime" : range.key === "24h" ? "datetime" : "time", yMin: metric.yMin, minSpan: metric.minSpan, axisDigits: metric.axisDigits, onZoom: setZoom });
  setZoom(false);
  load();
}

async function load() {
  els.title.textContent = `${metric.label}${metric.unit ? " (" + metric.unit + ")" : ""} – ${range.label}`;
  const s = await hist.series(range.key, metric.key);
  data = s;
  if ((range.live && chart.plot.series.length !== 2) || (!range.live && chart.plot.series.length !== 4)) return rebuild();
  draw(true);
}

function draw(reset) {
  if (!data) return;
  const d = range.live ? [data.t, data.avg] : [data.t, data.lo, data.hi, data.avg];
  chart.setData(d, reset || !zoomed);
  const vals = data.avg.filter(isNum);
  if (!vals.length) { els.read.replaceChildren(h("span", {}, "Chưa có dữ liệu trong khoảng thời gian này.")); return; }
  const lo = Math.min(...data.lo.filter(isNum)), hi = Math.max(...data.hi.filter(isNum));
  const u = metric.unit ? " " + metric.unit : "";
  els.read.replaceChildren(
    h("span", {}, "Trung bình ", h("b", {}, fmt(vals.reduce((a, b) => a + b, 0) / vals.length, metric.digits)), u),
    h("span", {}, "Thấp nhất ", h("b", {}, fmt(lo, metric.digits)), u),
    h("span", {}, "Cao nhất ", h("b", {}, fmt(hi, metric.digits)), u),
  );
}

let lastDraw = 0;
function onTel(t) {
  if (!visible || !range.live || !data || !t.ts || t.err) return;
  data.t.push(t.ts / 1000);
  const v = t[metric.key] ?? null;
  data.avg.push(v); data.lo.push(v); data.hi.push(v);
  const from = Date.now() / 1000 - range.span;
  let k = 0; while (k < data.t.length && data.t[k] < from) k++;
  if (k) for (const a of ["t", "avg", "lo", "hi"]) data[a].splice(0, k);
  if (performance.now() - lastDraw > 900) { lastDraw = performance.now(); draw(false); }
}

function renderDaily() {
  const en = energySnapshot();
  const days = [];
  const now = Date.now();
  for (let k = 13; k >= 0; k--) {
    const ms = now - k * 86400_000, key = calKeys(ms).day;
    days.push({ key, ms, kwh: en.daily[key] || 0 });
  }
  // Tiền mỗi ngày = phần tăng thêm hóa đơn tháng (bậc thang) do ngày đó
  const byMonth = {};
  for (const d of days) {
    const m = d.key.slice(0, 7);
    const before = Object.entries(en.daily).filter(([k]) => k.startsWith(m) && k < d.key).reduce((a, [, v]) => a + v, 0);
    d.cost = monthlyCost(before + d.kwh).total - monthlyCost(before).total;
    byMonth[m] = 1;
  }
  const t = days.map((d) => Math.floor(d.ms / 1000)), v = days.map((d) => +d.kwh.toFixed(3));
  dayChart?.setData([t, v]);
  const sum = days.reduce((a, d) => a + d.kwh, 0), cost = days.reduce((a, d) => a + d.cost, 0);
  els.daySum.replaceChildren(h("span", {}, "Tổng 14 ngày ", h("b", {}, fmt(sum, 2)), " kWh"), h("span", {}, "Khoảng ", h("b", {}, fmtVnd(cost))));
  els.dayTable.replaceChildren(h("table", { class: "tbl" },
    h("thead", {}, h("tr", {}, h("th", {}, "Ngày"), h("th", { class: "r" }, "kWh"), h("th", { class: "r" }, "Tiền điện"))),
    h("tbody", {}, ...days.slice().reverse().map((d) => h("tr", {}, h("td", {}, fmtDM(d.ms)), h("td", { class: "r" }, fmt(d.kwh, 2)), h("td", { class: "r" }, fmtVnd(d.cost)))))));
}

export const chartsView = {
  mount(el) {
    root = el; build();
    rebuild();
    dayChart = makeChart(els.dayBox, { kind: "bars", colorVar: "--s-p", unit: "kWh", digits: 2, label: "Điện năng", timeFmt: "day", yMin: 0, compact: false });
    renderDaily();
    store.on("telemetry", onTel);
    // Khoảng dài: tải lại mỗi phút; điện năng theo ngày cũng vậy
    setInterval(() => { if (visible) { if (!range.live) load(); renderDaily(); } }, 60_000);
  },
  show() { visible = true; if (chart) load(); renderDaily(); },
  hide() { visible = false; },
};
