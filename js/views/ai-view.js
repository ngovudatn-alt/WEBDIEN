// Màn hình Phân tích AI: chất lượng điện, bất thường, dự báo, gợi ý. Có chế độ dự phòng cục bộ.
import { CONFIG } from "../../config.js";
import { h, fmt, fmtVnd, fmtDateTime, ago } from "../util.js";
import { icon, toast } from "../widgets.js";
import { ai } from "../ai.js";

let root, visible = false;
const els = {};
const LEVEL = { tot: "Tốt", kha: "Khá", kem: "Kém", nguy_hiem: "Nguy hiểm" };
const LEVEL_CLS = { tot: "ok", kha: "ok", kem: "warn", nguy_hiem: "bad" };
const ST_TEXT = { ok: "Đạt", warn: "Cần lưu ý", bad: "Không đạt" };
const CONF = { thap: "thấp", trung_binh: "trung bình", cao: "cao" };

function build() {
  els.mode = h("span", { class: "mode-badge" }, "–");
  els.when = h("span", { class: "faint", style: "font-size:13px" });
  els.runBtn = h("button", { class: "btn primary", onclick: () => runNow() }, icon("ai"), "Phân tích ngay");
  els.reason = h("p", { class: "note", hidden: true, style: "margin-top:12px" });
  const head = h("article", { class: "card" },
    h("div", { class: "ai-head" },
      h("div", { class: "stack", style: "gap:6px" }, h("div", { class: "row wrap" }, h("h2", { style: "font-size:17px" }, "Phân tích chất lượng điện"), els.mode), els.when),
      h("div", { class: "row wrap" }, els.runBtn)),
    els.reason);
  els.body = h("div", {}, placeholder());
  root.append(head, els.body);
}

function placeholder() {
  return h("div", { class: "ai-grid" }, ...[1, 2, 3].map(() => h("article", { class: "card" }, h("div", { class: "skel", style: "height:18px; width:40%" }), h("div", { class: "skel", style: "height:64px; margin-top:12px" }))));
}

async function runNow() {
  try { await ai.run({ manual: true }); }
  catch (e) { toast({ title: "Chưa phân tích được", text: e.message, level: "info" }); }
  render();
}

/** Chạy nền khi mở trang: không hiện thông báo nếu chưa đủ số liệu */
async function runQuiet() {
  try { await ai.run(); } catch (e) { if (!e.notEnough) console.warn(e); }
  if (visible) render();
}

function syncHead() {
  const ks = ai.keyState;
  els.runBtn.disabled = ai.running;
  els.runBtn.replaceChildren(...(ai.running ? [h("span", { class: "spin" }), "Đang phân tích…"] : [icon("ai"), "Phân tích ngay"]));
  const L = ai.last;
  if (L) {
    els.mode.className = `mode-badge ${L.mode}`;
    els.mode.textContent = L.mode === "gemini" ? "Gemini AI" : "Phân tích cơ bản";
    const auto = CONFIG.AI.AUTO_INTERVAL_MIN ? `, tự chạy mỗi ${CONFIG.AI.AUTO_INTERVAL_MIN} phút` : "";
    els.when.textContent = `Lần gần nhất: ${fmtDateTime(L.at)} (${ago(L.at)})${auto}`;
    const why = L.error ? `Chưa gọi được Gemini (${L.error}). Đang hiện kết quả phân tích cơ bản.` : L.reason ? `${L.reason}, đang hiện kết quả phân tích cơ bản.` : "";
    els.reason.hidden = !why;
    els.reason.replaceChildren(icon("info"), h("span", {}, why));
  } else {
    els.mode.className = "mode-badge"; els.mode.textContent = ks === "ready" ? "Gemini AI" : "Phân tích cơ bản";
    els.when.textContent = "Ứng dụng tự phân tích khi đã có đủ số liệu.";
  }
}

function itemCard(title, it) {
  return h("div", { class: "q-item" },
    h("div", { class: "k" }, title, h("span", { class: `lvl ${it.status}` }, ST_TEXT[it.status])),
    h("p", {}, it.assessment || "–"));
}

function render() {
  syncHead();
  const L = ai.last;
  if (!L) return;
  const r = L.result, q = r.quality;
  const C = 2 * Math.PI * 46, cls = LEVEL_CLS[q.level];
  const ring = h("div", { class: "score-ring", role: "img", "aria-label": `Điểm chất lượng điện ${q.score} trên 100` });
  ring.innerHTML = `<svg viewBox="0 0 112 112"><circle class="bg" cx="56" cy="56" r="46" fill="none" stroke-width="10"/><circle class="fg" cx="56" cy="56" r="46" fill="none" stroke-width="10" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C}" style="--sc:var(--${cls})"/></svg>`;
  ring.append(h("div", { class: "lab" }, h("div", {}, h("b", {}, String(q.score)), h("span", {}, "/ 100"))));
  requestAnimationFrame(() => requestAnimationFrame(() => { ring.querySelector(".fg").style.strokeDashoffset = String(C * (1 - q.score / 100)); }));

  const quality = h("article", { class: "card ai-quality" },
    h("div", { class: "card-h" }, h("h2", {}, "Đánh giá chất lượng điện")),
    h("div", { class: "score" }, ring, h("div", {}, h("span", { class: `lvl ${cls}`, style: "margin:0" }, LEVEL[q.level]), h("p", { style: "margin-top:8px; font-size:15px" }, q.summary))),
    h("div", { class: "q-items" }, itemCard("Điện áp", q.voltage), itemCard("Tần số", q.frequency), itemCard("Hệ số công suất", q.power_factor), itemCard("Độ ổn định", q.stability)));

  const SEV_IC = { info: "info", warn: "alert", crit: "alert" };
  const anomalies = h("article", { class: "card" },
    h("div", { class: "card-h" }, h("h2", {}, "Bất thường và cảnh báo")),
    h("div", { class: "ai-list" }, ...r.anomalies.map((a) => h("div", { class: `ai-li ${a.severity}` }, h("span", { class: "ico" }, icon(SEV_IC[a.severity])), h("div", {}, h("b", {}, a.title), h("p", {}, a.detail))))));

  const f = r.forecast;
  const fc = h("article", { class: "card" },
    h("div", { class: "card-h" }, h("h2", {}, "Dự báo điện năng và tiền điện")),
    h("div", { class: "fc-grid" },
      h("div", { class: "e-stat" }, h("div", { class: "k" }, "Cả ngày hôm nay"), h("div", { class: "v" }, fmt(f.today_kwh, 2), h("small", {}, "kWh"))),
      h("div", { class: "e-stat" }, h("div", { class: "k" }, "Cả tháng này"), h("div", { class: "v" }, fmt(f.month_kwh, 1), h("small", {}, "kWh"))),
      h("div", { class: "e-stat accent", style: "grid-column:1/-1" }, h("div", { class: "k" }, "Tiền điện tháng dự kiến (gồm VAT)"), h("div", { class: "v" }, fmtVnd(f.month_cost_vnd)), h("div", { class: "s" }, `Độ tin cậy ${CONF[f.confidence]}`))),
    f.note ? h("p", { class: "sub faint", style: "margin-top:10px; font-size:13px" }, f.note) : null);

  const tips = h("article", { class: "card" },
    h("div", { class: "card-h" }, h("h2", {}, "Gợi ý tiết kiệm và xử lý")),
    h("div", { class: "ai-list" }, ...r.suggestions.map((a) => h("div", { class: "ai-li tip" }, h("span", { class: "ico" }, icon("check")), h("div", {}, h("b", {}, a.title), h("p", {}, a.detail))))));

  const raw = h("details", { class: "raw card" }, h("summary", {}, "Số liệu đã dùng để phân tích"), h("pre", {}, JSON.stringify(L.summary, null, 2)));
  els.body.replaceChildren(h("div", { class: "ai-grid" }, quality, anomalies, fc, tips), h("div", { style: "margin-top:14px" }, raw));
}

export const aiView = {
  mount(el) {
    root = el; build();
    ai.on("change", () => { syncHead(); if (!ai.running && visible) render(); });
    render();
    if (!ai.last) els.body.replaceChildren(h("article", { class: "card" }, h("div", { class: "empty" }, "Chưa có kết quả phân tích.")));
  },
  show() {
    visible = true; render();
    // Mở trang là phân tích luôn nếu chưa có kết quả Gemini hoặc kết quả đã cũ
    const L = ai.last, stale = !L || Date.now() - L.at > (CONFIG.AI.AUTO_INTERVAL_MIN || 30) * 60_000;
    if (!ai.running && (stale || (ai.keyState === "ready" && L.mode !== "gemini" && Date.now() - L.at > 60_000))) runQuiet();
  },
  hide() { visible = false; },
};
