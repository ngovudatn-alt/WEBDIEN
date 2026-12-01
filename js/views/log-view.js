// Màn hình Nhật ký: sự kiện/cảnh báo có lọc, xuất CSV số liệu và nhật ký, dung lượng lưu trữ.
import { CONFIG } from "../../config.js";
import { h, fmt, fmtDateTime, isNum, download, calKeys } from "../util.js";
import { icon, confirmBox, toast } from "../widgets.js";
import { store, EVENT_TYPES, LEVELS } from "../state.js";
import * as hist from "../history.js";
import { evRow } from "./overview.js";

let root, events = [], level = "all", type = "all", visible = false;
const els = {};

const valueText = (e) => (isNum(e.value) ? (e.type.includes("voltage") ? fmt(e.value, 1) + " V" : e.type === "over_current" ? fmt(e.value, 3) + " A" : e.type === "over_power" ? fmt(e.value, 1) + " W" : String(e.value)) : "");

function build() {
  const lvSeg = h("div", { class: "seg", role: "group", "aria-label": "Lọc theo mức độ" });
  for (const [k, lab] of [["all", "Tất cả"], ["info", LEVELS.info], ["warn", LEVELS.warn], ["crit", LEVELS.crit]])
    lvSeg.append(h("button", { type: "button", "aria-pressed": String(k === level), onclick: (e) => { level = k; for (const b of lvSeg.children) b.setAttribute("aria-pressed", "false"); e.currentTarget.setAttribute("aria-pressed", "true"); render(); } }, lab));
  els.type = h("select", { class: "plain", "aria-label": "Lọc theo loại", onchange: (e) => { type = e.target.value; render(); } },
    h("option", { value: "all" }, "Mọi loại sự kiện"), ...Object.entries(EVENT_TYPES).map(([k, v]) => h("option", { value: k }, v)));
  els.count = h("span", { class: "faint", style: "font-size:13px" });
  els.table = h("div", { class: "tbl-wrap ev-table" });
  els.cards = h("div", { class: "ev-list ev-cards" });
  const logCard = h("article", { class: "card" },
    h("div", { class: "card-h" }, h("span", { class: "ic" }, icon("list")), h("h2", {}, "Nhật ký sự kiện"), h("span", { class: "sp" }),
      h("button", { class: "btn sm", onclick: exportEvents }, icon("download"), "Xuất CSV")),
    h("div", { class: "log-tools" }, lvSeg, els.type, els.count), els.table, els.cards);

  els.exRange = h("select", { class: "plain", "aria-label": "Khoảng dữ liệu" },
    h("option", { value: "1h" }, "1 giờ gần nhất (chi tiết)"), h("option", { value: "3h" }, "3 giờ gần nhất (chi tiết)"),
    h("option", { value: "24h" }, "24 giờ (trung bình mỗi phút)"), h("option", { value: "7d" }, "7 ngày (trung bình mỗi phút)"), h("option", { value: "30d" }, "30 ngày (trung bình mỗi giờ)"));
  els.usage = h("dl", { class: "kv" });
  const dataCard = h("article", { class: "card" },
    h("div", { class: "card-h" }, h("span", { class: "ic" }, icon("download")), h("h2", {}, "Xuất số liệu")),
    h("div", { class: "row wrap" }, els.exRange, h("button", { class: "btn primary", onclick: exportData }, icon("download"), "Xuất CSV số liệu")),
    h("div", { class: "sec-title" }, "Bộ nhớ trên máy này"), els.usage,
    h("p", { class: "note", style: "margin-top:12px" }, icon("info"), h("span", {}, `Lịch sử được ghi trong lúc mở ứng dụng và lưu riêng trên máy này, tối đa khoảng ${Math.round(CONFIG.HISTORY.HOUR_KEEP_D / 30)} tháng.`)),
    h("div", { class: "row", style: "margin-top:12px" }, h("button", { class: "btn danger", onclick: clearData }, "Xóa lịch sử trên máy này")));
  root.append(h("div", { class: "stack" }, logCard, dataCard));
}

function filtered() { return events.filter((e) => (level === "all" || e.level === level) && (type === "all" || e.type === type)); }

function render() {
  const list = filtered();
  els.count.textContent = `${list.length} sự kiện`;
  if (!list.length) {
    const empty = h("div", { class: "empty" }, events.length ? "Không có sự kiện phù hợp." : "Chưa có sự kiện nào.");
    els.table.replaceChildren(empty); els.cards.replaceChildren(empty.cloneNode(true)); return;
  }
  const rows = list.slice(0, 400);
  els.table.replaceChildren(h("table", { class: "tbl" },
    h("thead", {}, h("tr", {}, h("th", {}, "Thời điểm"), h("th", {}, "Sự kiện"), h("th", {}, "Mức độ"), h("th", { class: "r" }, "Giá trị"))),
    h("tbody", {}, ...rows.map((e) => h("tr", {},
      h("td", {}, fmtDateTime(e.ts)), h("td", {}, EVENT_TYPES[e.type] || e.type),
      h("td", {}, h("span", { class: `lv-tag ${e.level}` }, LEVELS[e.level] || e.level)),
      h("td", { class: "r" }, valueText(e)))))));
  els.cards.replaceChildren(...rows.slice(0, 120).map(evRow));
}

async function renderUsage() {
  const [u, n] = await Promise.all([hist.usage(), hist.countRaw()]);
  const mb = (b) => (b / 1048576).toFixed(1) + " MB";
  els.usage.replaceChildren(
    h("dt", {}, "Bản ghi chi tiết"), h("dd", {}, n.toLocaleString(CONFIG.LOCALE)),
    h("dt", {}, "Sự kiện"), h("dd", {}, events.length.toLocaleString(CONFIG.LOCALE)),
    h("dt", {}, "Dung lượng đã dùng"), h("dd", {}, u ? `${mb(u.used)} / ${mb(u.quota)}` : "Không xác định"));
}

function csv(rows) { return rows.map((r) => r.map((c) => (c == null ? "" : /[",\n;]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : c)).join(",")).join("\n"); }
const fileTag = () => calKeys().day + (store.mode === "demo" ? "-demo" : "");

function exportEvents() {
  const list = filtered();
  if (!list.length) return toast({ title: "Không có sự kiện để xuất", level: "info" });
  download(`nhat-ky-${fileTag()}.csv`, csv([["thoi_diem", "unix_ms", "loai", "ten", "muc_do", "gia_tri", "nguon"],
    ...list.map((e) => [fmtDateTime(e.ts), e.ts, e.type, EVENT_TYPES[e.type] || "", e.level, e.value ?? "", e.src])]));
}

async function exportData() {
  const r = els.exRange.value;
  let rows = [];
  if (r === "1h" || r === "3h") {
    const raw = await hist.rawSince(Date.now() - (r === "1h" ? 1 : 3) * 3600_000);
    rows = [["thoi_diem", "unix_ms", "u_V", "i_A", "p_W", "e_kWh", "f_Hz", "pf", "s_VA", "q_VAr", "alarm"],
      ...raw.map((x) => [fmtDateTime(x.ts), x.ts, x.u, x.i, x.p, x.e, x.f, x.pf, x.s, x.q, x.alarm])];
  } else {
    const keys = ["u", "i", "p"], extra = ["f", "pf", "s", "q"];
    const sers = await Promise.all([...keys, ...extra].map((k) => hist.series(r, k)));
    const head = ["thoi_diem", "unix_ms", "u_tb", "u_min", "u_max", "i_tb", "i_min", "i_max", "p_tb", "p_min", "p_max", "f_tb", "pf_tb", "s_tb", "q_tb"];
    rows = [head, ...sers[0].t.map((t, k) => {
      const out = [fmtDateTime(t * 1000), t * 1000];
      for (let j = 0; j < 3; j++) out.push(...[sers[j].avg[k], sers[j].lo[k], sers[j].hi[k]].map((v) => (isNum(v) ? +v.toFixed(3) : "")));
      for (let j = 3; j < 7; j++) out.push(isNum(sers[j].avg[k]) ? +sers[j].avg[k].toFixed(3) : "");
      return out;
    })];
  }
  if (rows.length < 2) return toast({ title: "Chưa có số liệu trong khoảng này", level: "info" });
  download(`so-lieu-${r}-${fileTag()}.csv`, csv(rows));
  toast({ title: "Đã xuất CSV", text: `${rows.length - 1} dòng số liệu`, level: "ok", timeout: 3000 });
}

async function clearData() {
  if (!(await confirmBox({ title: "Xóa lịch sử trên máy này?", text: "Số liệu, nhật ký và thống kê điện năng lưu trên máy này sẽ bị xóa. Thiết bị đo không bị ảnh hưởng.", ok: "Xóa lịch sử", danger: true }))) return;
  await hist.clearAll();
  location.reload();
}

export const logView = {
  async mount(el) {
    root = el; build();
    events = await hist.getEvents(2000);
    render(); renderUsage();
    store.on("event", (e) => { events.unshift(e); if (visible) render(); });
  },
  show() { visible = true; render(); renderUsage(); },
  hide() { visible = false; },
};
