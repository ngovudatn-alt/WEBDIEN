// Màn hình Điều khiển: bật/tắt hệ thống, còi, chu kỳ gửi, ngưỡng cảnh báo, reset điện năng, khởi động lại.
// Trạng thái hiển thị luôn lấy từ telemetry/settings của thiết bị, không chỉ theo thao tác người dùng.
import { CONFIG } from "../../config.js";
import { h, fmt, fmtTime, ago } from "../util.js";
import { icon, switchEl, confirmBox, toast } from "../widgets.js";
import { store } from "../state.js";
import { commands, CMD_TEXT } from "../commands.js";

const L = CONFIG.LIMITS;
let root, visible = false;
const els = {};

async function run(cmd, params, okText) {
  try {
    await commands.send(cmd, params);
    toast({ title: okText || "Thiết bị đã thực hiện", text: CMD_TEXT[cmd], level: "ok", timeout: 3000 });
    return true;
  } catch (e) {
    toast({ title: `${CMD_TEXT[cmd]} thất bại`, text: e.message, level: "warn" });
    return false;
  } finally { syncAll(); }
}

function ctlItem(ic, title, sub, right) {
  const subEl = h("span", {}, sub), icEl = h("span", { class: "big-ic" }, icon(ic));
  return { el: h("div", { class: "ctl-item" }, icEl, h("div", { class: "txt" }, h("b", {}, title), subEl), right), subEl, icEl };
}

function build() {
  // Hệ thống
  els.power = switchEl({ label: "Bật/tắt hệ thống", onchange: async (want) => {
    if (!want && !(await confirmBox({ title: "Chuyển thiết bị sang chế độ chờ?", text: "Màn hình và còi sẽ tắt. Thiết bị vẫn đo và gửi số liệu bình thường.", ok: "Tắt hệ thống" }))) return;
    run("power", { value: want }, want ? "Đã bật hệ thống" : "Đã chuyển sang chế độ chờ");
  } });
  els.powerItem = ctlItem("power", "Hệ thống", "–", els.power.el);
  els.buzzer = switchEl({ label: "Bật/tắt còi", onchange: (want) => run("buzzer", { value: want }, want ? "Đã bật còi" : "Đã tắt còi") });
  els.buzzItem = ctlItem("bell", "Còi cảnh báo", "–", els.buzzer.el);
  const sysCard = h("article", { class: "card" }, h("div", { class: "card-h" }, h("h2", {}, "Thiết bị")), h("div", { class: "stack", style: "gap:10px" }, els.powerItem.el, els.buzzItem.el));

  // Chu kỳ gửi
  els.intSeg = h("div", { class: "seg", role: "group", "aria-label": "Chu kỳ gửi có sẵn" });
  for (const v of [1000, 2000, 5000, 10000, 30000, 60000]) els.intSeg.append(h("button", { type: "button", "data-v": v, "aria-pressed": "false", onclick: () => setInterval_(v) }, v < 60000 ? `${v / 1000} giây` : "1 phút"));
  els.intInput = h("input", { type: "number", inputmode: "numeric", min: L.interval_ms[0], max: L.interval_ms[1], step: 100, "aria-label": "Chu kỳ tùy chọn (ms)" });
  els.intErr = h("div", { class: "err" });
  els.intCur = h("span", { class: "muted" }, "–");
  const intCard = h("article", { class: "card" },
    h("div", { class: "card-h" }, h("h2", {}, "Chu kỳ gửi số liệu"), h("span", { class: "sp" }), els.intCur),
    els.intSeg,
    h("form", { class: "row", style: "margin-top:12px; align-items:flex-start", onsubmit: (e) => { e.preventDefault(); setInterval_(+els.intInput.value); } },
      h("div", { class: "field grow" }, h("div", { class: "input-u" }, els.intInput, h("span", {}, "ms")), els.intErr),
      h("button", { class: "btn", type: "submit" }, "Áp dụng")),
    h("p", { class: "field hint", style: "margin-top:4px" }, `Trong khoảng ${L.interval_ms[0]}–${L.interval_ms[1]} ms.`));

  // Ngưỡng cảnh báo
  const fields = [
    ["uv", "Thấp áp dưới", "V", 1], ["ov", "Quá áp trên", "V", 1], ["oc", "Quá dòng trên", "A", 0.1], ["op", "Quá công suất trên", "W", 10],
  ];
  els.th = {};
  const grid = h("div", { class: "th-grid" });
  for (const [k, lab, unit, step] of fields) {
    const inp = h("input", { type: "number", inputmode: "decimal", step, min: L[k][0], max: L[k][1], id: `th-${k}`, oninput: validate });
    const wrap = h("div", { class: "input-u" }, inp, h("span", {}, unit));
    const err = h("div", { class: "err" });
    els.th[k] = { inp, wrap, err };
    grid.append(h("div", { class: "field" }, h("label", { for: `th-${k}` }, lab), wrap, err, h("span", { class: "hint" }, `${L[k][0]}–${L[k][1]} ${unit}`)));
  }
  els.thApply = h("button", { class: "btn primary", type: "submit" }, "Lưu ngưỡng");
  els.thReset = h("button", { class: "btn ghost", type: "button", onclick: () => fillThresholds(true) }, "Hoàn tác");
  const thCard = h("article", { class: "card ctl-wide" },
    h("div", { class: "card-h" }, h("h2", {}, "Ngưỡng cảnh báo")),
    h("form", { onsubmit: (e) => { e.preventDefault(); applyThresholds(); }, novalidate: true }, grid,
      h("div", { class: "row", style: "margin-top:14px; justify-content:flex-end" }, els.thReset, els.thApply)),
    );

  // Bảo trì
  const maint = h("article", { class: "card" },
    h("div", { class: "card-h" }, h("h2", {}, "Bảo trì")),
    h("div", { class: "stack", style: "gap:10px" },
      h("button", { class: "btn", onclick: () => run("get_settings", {}, "Đã tải lại cài đặt") }, icon("refresh"), "Tải lại cài đặt"),
      h("button", { class: "btn danger", onclick: async () => {
        if (await confirmBox({ title: "Đặt lại chỉ số điện năng về 0?", text: "Không thể khôi phục chỉ số cũ. Thống kê theo ngày và tháng vẫn được giữ.", ok: "Đặt lại", danger: true })) run("reset_energy", {}, "Đã đặt lại chỉ số điện năng");
      } }, "Đặt lại chỉ số điện năng"),
      h("button", { class: "btn danger", onclick: async () => {
        if (await confirmBox({ title: "Khởi động lại thiết bị?", text: "Thiết bị sẽ tạm mất kết nối khoảng 10–20 giây.", ok: "Khởi động lại", danger: true })) run("restart", {}, "Thiết bị đang khởi động lại");
      } }, icon("power"), "Khởi động lại thiết bị")));

  // Lịch sử lệnh
  els.log = h("div", { class: "cmd-log", "aria-live": "polite" }, h("div", { class: "empty" }, "Chưa có thao tác nào."));
  const logCard = h("article", { class: "card" }, h("div", { class: "card-h" }, h("h2", {}, "Thao tác gần đây")), els.log);

  els.warn = h("p", { class: "note", hidden: true, style: "margin-bottom:14px" });
  root.append(els.warn, h("div", { class: "ctl-grid" }, sysCard, intCard, thCard, maint, logCard));
}

function setInterval_(v) {
  if (!Number.isInteger(v) || v < L.interval_ms[0] || v > L.interval_ms[1]) { els.intErr.textContent = `Nhập số nguyên từ ${L.interval_ms[0]} đến ${L.interval_ms[1]}`; return; }
  els.intErr.textContent = "";
  run("set_interval", { value: v }, `Đã đổi chu kỳ thành ${v} ms`);
}

function validate() {
  let ok = true;
  const val = {};
  for (const [k, f] of Object.entries(els.th)) {
    const raw = f.inp.value.trim();
    const v = raw === "" ? NaN : +raw;
    let msg = "";
    if (raw === "" || !Number.isFinite(v)) msg = "Nhập một số";
    else if (v < L[k][0] || v > L[k][1]) msg = `Ngoài khoảng ${L[k][0]}–${L[k][1]}`;
    val[k] = v;
    f.err.textContent = msg; f.wrap.classList.toggle("invalid", !!msg);
    if (msg) ok = false;
  }
  if (ok && val.uv >= val.ov) { els.th.uv.err.textContent = "Phải nhỏ hơn ngưỡng quá áp"; els.th.uv.wrap.classList.add("invalid"); ok = false; }
  return ok ? val : null;
}

async function applyThresholds() {
  const val = validate(); if (!val) return;
  const cur = store.thresholds, diff = {};
  for (const k of ["uv", "ov", "oc", "op"]) if (val[k] !== cur[k]) diff[k] = val[k];
  if (!Object.keys(diff).length) return toast({ title: "Ngưỡng không thay đổi", level: "info", timeout: 2500 });
  els.thApply.disabled = true; els.thApply.replaceChildren(h("span", { class: "spin" }), "Đang gửi…");
  await run("set_thresholds", diff, "Đã lưu ngưỡng mới");
  els.thApply.disabled = false; els.thApply.textContent = "Lưu ngưỡng";
}

let thDirty = false;
function fillThresholds(force = false) {
  const th = store.thresholds;
  const active = [...Object.values(els.th)].some((f) => f.inp === document.activeElement);
  if (!force && (active || thDirty)) return;
  for (const [k, f] of Object.entries(els.th)) { f.inp.value = th[k]; f.err.textContent = ""; f.wrap.classList.remove("invalid"); }
  thDirty = false;
}

function syncAll() {
  const t = store.tel, s = store.settings;
  const connected = store.conn.state === "connected";
  const devOk = store.deviceState === "online" || store.deviceState === "stale";
  els.warn.hidden = connected && devOk;
  els.warn.replaceChildren(icon("alert"), h("span", {}, !connected ? "Chưa có kết nối nên chưa gửi được lệnh." : "Thiết bị đang mất kết nối, lệnh có thể không tới được thiết bị."));

  els.power.set(t?.on); els.power.pending(commands.pendingOf("power")); els.power.disabled(!connected || !t);
  els.powerItem.subEl.textContent = t ? (t.on ? "Đang hoạt động" : "Đang ở chế độ chờ") : "Chưa có số liệu";
  els.powerItem.icEl.classList.toggle("on", !!t?.on);
  els.buzzer.set(s?.buzzer); els.buzzer.pending(commands.pendingOf("buzzer")); els.buzzer.disabled(!connected || !s);
  els.buzzItem.subEl.textContent = s ? (s.buzzer ? "Kêu khi có cảnh báo" : "Đã tắt tiếng") : "Đang chờ thiết bị";
  els.buzzItem.icEl.classList.toggle("on", !!s?.buzzer);

  const iv = s?.interval_ms;
  els.intCur.textContent = iv ? `Hiện tại: ${iv >= 1000 ? fmt(iv / 1000, iv % 1000 ? 1 : 0) + " giây" : iv + " ms"}` : "Đang chờ thiết bị";
  for (const b of els.intSeg.children) b.setAttribute("aria-pressed", String(+b.dataset.v === iv));
  if (iv && document.activeElement !== els.intInput) els.intInput.value = iv;
  fillThresholds();
}

const ST_ICON = { sending: null, sent: null, ok: "check", fail: "x", timeout: "x" };
const ST_TEXT = { sending: "Đang gửi…", sent: "Đang chờ thiết bị…", ok: "Thành công", fail: "Thất bại", timeout: "Hết thời gian chờ" };
function renderLog() {
  if (!commands.list.length) return;
  els.log.replaceChildren(...commands.list.map((c) => {
    const params = Object.entries(c.body).filter(([k]) => k !== "id" && k !== "cmd").map(([k, v]) => `${k}=${v}`).join(", ");
    return h("div", { class: "cmd" },
      h("span", { class: `st ${c.status}` }, ST_ICON[c.status] ? icon(ST_ICON[c.status]) : h("span", { class: "spin" })),
      h("div", {}, CMD_TEXT[c.cmd] || c.cmd, h("small", {}, ST_TEXT[c.status] + (c.status !== "ok" && c.msg ? `: ${c.msg}` : ""))),
      h("span", { class: "faint", style: "font-size:12px" }, fmtTime(c.t)));
  }));
}

export const controlView = {
  mount(el) {
    root = el; build();
    for (const f of Object.values(els.th)) f.inp.addEventListener("input", () => (thDirty = true));
    store.on("telemetry", () => visible && syncAll());
    store.on("settings", () => { thDirty = false; syncAll(); });
    store.on("conn", () => syncAll());
    commands.on("change", () => { renderLog(); syncAll(); });
    syncAll();
  },
  show() { visible = true; syncAll(); renderLog(); },
  hide() { visible = false; },
};
