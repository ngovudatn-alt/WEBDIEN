// Phân tích chất lượng điện và dự báo: gọi Gemini (khóa đã mã hóa) hoặc dùng quy tắc cục bộ dự phòng.
import { CONFIG } from "../config.js";
import { Emitter, calKeys, isNum, ls, fmtDateTime } from "./util.js";
import * as hist from "./history.js";
import { energySnapshot } from "./energy.js";
import { monthlyCost, currentTier } from "./tariff.js";
import { store, ALARM_BITS, EVENT_TYPES } from "./state.js";

// Giải chuỗi khóa trong config.js (XOR + base64 đảo ngược) – chỉ để khóa không nằm ở dạng chữ thường
const KEY_MASK = "pm01-dien";
function revealKey(s) {
  if (!s) return null;
  try {
    const bin = atob(String(s).trim().split("").reverse().join(""));
    return [...bin].map((c, i) => String.fromCharCode(c.charCodeAt(0) ^ KEY_MASK.charCodeAt(i % KEY_MASK.length))).join("");
  } catch { return null; }
}
const D = CONFIG.DISPLAY;
const r1 = (v, d = 1) => (isNum(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

// ===================================================================== tóm tắt số liệu
function pickStats(s) {
  if (!s || !s.minutes) return null;
  return {
    minutes: s.minutes,
    u: s.u && { avg: r1(s.u.avg), min: r1(s.u.min), max: r1(s.u.max), std: r1(s.u.std, 2), out_of_tol_pct: r1(s.u.outOfTolPct) },
    i: s.i && { avg: r1(s.i.avg, 3), max: r1(s.i.max, 3) },
    p: s.p && { avg: r1(s.p.avg), min: r1(s.p.min), max: r1(s.p.max) },
    f: s.f && { avg: r1(s.f.avg, 2), min: r1(s.f.min, 2), max: r1(s.f.max, 2) },
    pf: s.pf && { avg: r1(s.pf.avg, 2), min: r1(s.pf.min, 2) },
    alarm_minutes: s.alarmMinutes, sensor_error_minutes: s.errMinutes,
  };
}

function countEvents(list) {
  const out = {};
  for (const e of list) if (e.src !== "web") out[e.type] = (out[e.type] || 0) + 1;
  return out;
}

/** Tạo bản tóm tắt gọn để gửi cho AI (không gửi dữ liệu thô) */
export async function buildSummary() {
  const now = Date.now();
  const [s1h, s24h, s7d, hourly, ev24, ev7] = await Promise.all([
    hist.stats(now - 3600_000), hist.stats(now - 86400_000), hist.stats(now - 7 * 86400_000),
    hist.hourlyPower(24), hist.eventsSince(now - 86400_000), hist.eventsSince(now - 7 * 86400_000),
  ]);
  const t = store.tel, th = store.thresholds, en = energySnapshot(now), k = calKeys(now);
  const days = Object.entries(en.daily).sort(([a], [b]) => a.localeCompare(b)).slice(-15);
  const daily = Object.fromEntries(days.map(([d, v]) => [d, r1(v, 2)]));
  const local = forecast({ en, k, s1h, s7d, hourly });
  return {
    generated_at: fmtDateTime(now),
    timezone: CONFIG.TIMEZONE,
    device: CONFIG.DEVICE_NAME,
    nominal: { voltage_v: D.U_NOMINAL, voltage_tol_pct: D.U_TOL_PCT, frequency_hz: D.F_NOMINAL },
    device_thresholds: { under_voltage_v: th.uv, over_voltage_v: th.ov, over_current_a: th.oc, over_power_w: th.op },
    latest: t ? {
      u_v: t.u, i_a: t.i, p_w: t.p, s_va: t.s, q_var: t.q, f_hz: t.f, pf: t.pf, energy_counter_kwh: t.e, system_on: t.on,
      active_alarms: ALARM_BITS.filter((b) => (t.alarm || 0) & b.bit).map((b) => b.label),
      sensor_error: t.err || 0, data_age_s: store.telRx ? Math.round((now - store.telRx) / 1000) : null,
    } : null,
    windows: { last_1h: pickStats(s1h), last_24h: pickStats(s24h), last_7d: pickStats(s7d) },
    hourly_avg_power_w_24h: hourly.filter((x) => isNum(x.p)).map((x) => ({ hour: calKeys(x.t).hour, p: r1(x.p) })),
    energy: {
      today_kwh: r1(en.today, 3), month_kwh: r1(en.month, 3), day_of_month: k.dayOfMonth, days_in_month: k.daysInMonth,
      hour_now: k.hour, tracking_since: en.since ? fmtDateTime(en.since) : null, daily_kwh: daily,
    },
    events: { last_24h: countEvents(ev24), last_7d: countEvents(ev7) },
    tariff: { name: CONFIG.TARIFF.NAME, effective: CONFIG.TARIFF.EFFECTIVE, vat_rate: CONFIG.TARIFF.VAT_RATE, tiers_vnd_per_kwh: CONFIG.TARIFF.TIERS.map((x) => ({ up_to_kwh: x.upTo, price: x.price })) },
    local_forecast: { today_kwh: r1(local.today, 2), month_kwh: r1(local.month, 1), month_cost_vnd: Math.round(local.cost.total) },
    _samples: s7d.samples || 0,
  };
}

// ===================================================================== dự báo tuyến tính
function forecast({ en, k, s1h, s7d, hourly }) {
  // Hồ sơ công suất theo giờ trong ngày (từ dữ liệu giờ gần đây), dùng cho các giờ còn lại hôm nay
  const byHour = new Array(24).fill(null);
  const cnt = new Array(24).fill(0);
  for (const x of hourly) if (isNum(x.p)) { const hh = calKeys(x.t).hour; byHour[hh] = (byHour[hh] || 0) + x.p; cnt[hh]++; }
  const pNow = s1h?.p?.avg ?? s7d?.p?.avg ?? store.tel?.p ?? 0;
  let rest = 0;
  for (let hh = k.hour + 1; hh < 24; hh++) rest += (cnt[hh] ? byHour[hh] / cnt[hh] : pNow) / 1000;
  const partial = (1 - (new Date().getMinutes() / 60)) * pNow / 1000;
  const today = en.today + rest + partial;
  // Trung bình ngày từ các ngày đã qua (tối đa 7 ngày), nếu chưa có thì lấy dự báo hôm nay
  const past = Object.entries(en.daily).filter(([d]) => d < k.day).slice(-7).map(([, v]) => v);
  const avgDay = past.length ? past.reduce((a, b) => a + b, 0) / past.length : today;
  const month = en.month - en.today + today + avgDay * (k.daysInMonth - k.dayOfMonth);
  return { today, month, avgDay, pNow, cost: monthlyCost(month), daysOfData: past.length };
}

// ===================================================================== phân tích cục bộ (dự phòng)
export async function localAnalysis(sum) {
  const w1 = sum.windows.last_1h, w24 = sum.windows.last_24h || w1, w7 = sum.windows.last_7d || w24;
  const base = w24 || {};
  const th = sum.device_thresholds;
  const uAvg = base.u?.avg ?? sum.latest?.u_v, uDevPct = isNum(uAvg) ? ((uAvg - D.U_NOMINAL) / D.U_NOMINAL) * 100 : 0;
  const outTol = base.u?.out_of_tol_pct ?? 0;
  const fDev = base.f ? Math.max(Math.abs(base.f.max - D.F_NOMINAL), Math.abs(base.f.min - D.F_NOMINAL)) : 0;
  const pf = base.pf?.avg ?? sum.latest?.pf;
  const pAvg = base.p?.avg ?? sum.latest?.p_w ?? 0;
  const std = base.u?.std ?? 0;
  const ev24 = sum.events.last_24h || {};
  const alarms24 = Object.entries(ev24).filter(([k]) => ["under_voltage", "over_voltage", "over_current", "over_power"].includes(k)).reduce((a, [, v]) => a + v, 0);

  const uPen = Math.min(35, outTol * 0.7 + Math.max(0, Math.abs(uDevPct) - 2) * 4);
  const fPen = Math.min(20, Math.max(0, fDev - D.F_WARN) * 40);
  const pfPen = pAvg > 50 && isNum(pf) ? Math.min(20, Math.max(0, D.PF_GOOD - pf) * 60) : 0;
  const aPen = Math.min(20, alarms24 * 2 + (base.alarm_minutes || 0) * 0.3);
  const sPen = Math.min(10, Math.max(0, std - 2) * 2);
  const score = Math.max(0, Math.round(100 - uPen - fPen - pfPen - aPen - sPen));
  const level = score >= 85 ? "tot" : score >= 70 ? "kha" : score >= 50 ? "kem" : "nguy_hiem";
  const st = (bad, warn) => (bad ? "bad" : warn ? "warn" : "ok");

  const q = {
    score, level,
    summary: score >= 85 ? "Nguồn điện ổn định, các thông số nằm trong giới hạn cho phép." :
      score >= 70 ? "Nguồn điện nhìn chung ổn, có một vài thời điểm lệch chuẩn cần theo dõi." :
      score >= 50 ? "Chất lượng điện chưa tốt: điện áp hoặc cảnh báo xuất hiện khá thường xuyên." : "Chất lượng điện kém, nên kiểm tra nguồn và thiết bị sớm.",
    voltage: { status: st(Math.abs(uDevPct) > 10 || outTol > 20, Math.abs(uDevPct) > D.U_TOL_PCT || outTol > 5),
      assessment: isNum(uAvg) ? `Trung bình ${r1(uAvg)} V (lệch ${r1(uDevPct)}% so với ${D.U_NOMINAL} V), ${r1(outTol)}% thời gian nằm ngoài ±${D.U_TOL_PCT}%.` : "Chưa đủ dữ liệu điện áp." },
    frequency: { status: st(fDev > D.F_DANGER, fDev > D.F_WARN), assessment: base.f ? `Dao động ${base.f.min}–${base.f.max} Hz, lệch tối đa ${r1(fDev, 2)} Hz.` : "Chưa đủ dữ liệu tần số." },
    power_factor: { status: pAvg < 50 ? "ok" : st(pf < D.PF_POOR, pf < D.PF_GOOD),
      assessment: isNum(pf) ? `cos φ trung bình ${pf}${pAvg < 50 ? " (tải nhỏ nên chỉ số này ít ý nghĩa)" : ""}.` : "Chưa có dữ liệu." },
    stability: { status: st(std > 6, std > 3), assessment: `Độ lệch chuẩn điện áp ${r1(std, 2)} V; ${alarms24} lần vượt ngưỡng trong 24 giờ.` },
  };

  const an = [];
  const L = sum.latest;
  if (L?.sensor_error) an.push({ title: "Mất tín hiệu cảm biến", detail: "Số đo đang hiện là giá trị cuối cùng. Kiểm tra lưới điện và dây nối cảm biến.", severity: "crit" });
  if (base.u && base.u.max > th.over_voltage_v) an.push({ title: "Có lúc quá áp", detail: `Điện áp cao nhất ${base.u.max} V, vượt ngưỡng ${th.over_voltage_v} V.`, severity: "warn" });
  if (base.u && base.u.min < th.under_voltage_v) an.push({ title: "Có lúc sụt áp", detail: `Điện áp thấp nhất ${base.u.min} V, dưới ngưỡng ${th.under_voltage_v} V.`, severity: "warn" });
  if (base.p && base.p.max > th.over_power_w) an.push({ title: "Công suất vượt ngưỡng", detail: `Đỉnh ${base.p.max} W, ngưỡng ${th.over_power_w} W. Tránh dùng đồng thời nhiều thiết bị công suất lớn.`, severity: "crit" });
  if (ev24.pzem_lost) an.push({ title: "Cảm biến chập chờn", detail: `Mất tín hiệu ${ev24.pzem_lost} lần trong 24 giờ qua.`, severity: "warn" });
  if (ev24.reboot > 1) an.push({ title: "Thiết bị khởi động lại nhiều lần", detail: `${ev24.reboot} lần trong 24 giờ – kiểm tra nguồn cấp và WiFi.`, severity: "warn" });
  if (w1?.p && w24?.p && w24.p.avg > 0 && w1.p.avg > w24.p.avg * 2.5 && w1.p.avg > 300) an.push({ title: "Tải tăng bất thường", detail: `Công suất 1 giờ qua (${w1.p.avg} W) cao gấp ${r1(w1.p.avg / w24.p.avg)} lần trung bình 24 giờ.`, severity: "info" });
  if (!an.length) an.push({ title: "Không phát hiện bất thường", detail: "Các thông số trong khoảng thời gian gần đây đều bình thường.", severity: "info" });

  const fc = sum.local_forecast;
  const tier = currentTier(fc.month_kwh);
  const tips = [];
  if (w7?.p && isNum(w7.p.min) && w7.p.min > 10) tips.push({ title: "Giảm tải nền", detail: `Tải nền thấp nhất khoảng ${Math.round(w7.p.min)} W (≈ ${r1((w7.p.min * 24 * 30) / 1000, 0)} kWh/tháng). Rút sạc, tắt thiết bị chờ khi không dùng.` });
  if (pAvg > 50 && isNum(pf) && pf < D.PF_GOOD) tips.push({ title: "Cải thiện hệ số công suất", detail: `cos φ ${pf} còn thấp: ưu tiên thiết bị inverter, kiểm tra động cơ/chấn lưu cũ.` });
  if (tier && tier.to != null && fc.month_kwh > tier.to - 25)
    tips.push({ title: "Sắp lên bậc giá cao hơn", detail: `Dự báo ${fc.month_kwh} kWh/tháng, gần mốc ${tier.to} kWh. Giữ dưới mốc này để phần vượt không bị tính giá bậc ${tier.index + 1}.` });
  else if (tier && tier.index > 1 && fc.month_kwh - tier.from < 25)
    tips.push({ title: "Vừa vượt sang bậc " + tier.index, detail: `Chỉ cần bớt khoảng ${Math.ceil(fc.month_kwh - tier.from)} kWh trong tháng là quay về bậc ${tier.index - 1} (${CONFIG.TARIFF.TIERS[tier.index - 2].price} đ/kWh).` });
  const peak = (sum.hourly_avg_power_w_24h || []).reduce((m, x) => (x.p > (m?.p ?? -1) ? x : m), null);
  if (peak && peak.p > 500) tips.push({ title: "Giãn giờ dùng điện", detail: `Giờ cao nhất trong ngày khoảng ${peak.hour}h (${Math.round(peak.p)} W). Dời bớt máy giặt, bình nóng lạnh sang giờ khác.` });
  if (Math.abs(uDevPct) > D.U_TOL_PCT) tips.push({ title: "Kiểm tra điện áp nguồn", detail: "Điện áp lệch chuẩn kéo dài: báo điện lực khu vực hoặc dùng ổn áp cho thiết bị nhạy cảm." });
  tips.push({ title: "Điều hòa ở 26–27 °C", detail: "Mỗi độ tăng thêm tiết kiệm khoảng vài phần trăm điện năng của máy." });

  // Viết số kiểu Việt Nam (dấu phẩy thập phân) trong câu chữ
  const vn = (o) => JSON.parse(JSON.stringify(o, (k, v) => (typeof v === "string" ? v.replace(/(\d)\.(\d)/g, "$1,$2") : v)));
  return vn({
    quality: q,
    anomalies: an.slice(0, 6),
    forecast: {
      today_kwh: fc.today_kwh, month_kwh: fc.month_kwh, month_cost_vnd: fc.month_cost_vnd,
      confidence: sum.windows.last_7d?.minutes > 3 * 1440 ? "trung_binh" : "thap",
      note: "Dựa trên mức dùng điện những ngày gần đây.",
    },
    suggestions: tips.slice(0, 5),
  });
}

// ===================================================================== Gemini
const SCHEMA = {
  type: "OBJECT",
  properties: {
    quality: {
      type: "OBJECT",
      properties: {
        score: { type: "INTEGER", description: "Điểm chất lượng điện 0–100" },
        level: { type: "STRING", enum: ["tot", "kha", "kem", "nguy_hiem"] },
        summary: { type: "STRING" },
        voltage: { $ref: "item" }, frequency: { $ref: "item" }, power_factor: { $ref: "item" }, stability: { $ref: "item" },
      },
      required: ["score", "level", "summary", "voltage", "frequency", "power_factor", "stability"],
    },
    anomalies: { type: "ARRAY", items: { type: "OBJECT", properties: { title: { type: "STRING" }, detail: { type: "STRING" }, severity: { type: "STRING", enum: ["info", "warn", "crit"] } }, required: ["title", "detail", "severity"] } },
    forecast: {
      type: "OBJECT",
      properties: {
        today_kwh: { type: "NUMBER" }, month_kwh: { type: "NUMBER" }, month_cost_vnd: { type: "NUMBER" },
        confidence: { type: "STRING", enum: ["thap", "trung_binh", "cao"] }, note: { type: "STRING" },
      },
      required: ["today_kwh", "month_kwh", "month_cost_vnd", "confidence", "note"],
    },
    suggestions: { type: "ARRAY", items: { type: "OBJECT", properties: { title: { type: "STRING" }, detail: { type: "STRING" } }, required: ["title", "detail"] } },
  },
  required: ["quality", "anomalies", "forecast", "suggestions"],
};
// Thay $ref bằng định nghĩa thật (API chỉ hỗ trợ một tập con OpenAPI)
const ITEM = { type: "OBJECT", properties: { status: { type: "STRING", enum: ["ok", "warn", "bad"] }, assessment: { type: "STRING" } }, required: ["status", "assessment"] };
for (const k of ["voltage", "frequency", "power_factor", "stability"]) SCHEMA.properties.quality.properties[k] = ITEM;

const SYSTEM = `Bạn là kỹ sư điện phân tích chất lượng điện năng cho một hộ/phòng dùng điện 1 pha 220 V – 50 Hz tại Việt Nam.
Dữ liệu là BẢN TÓM TẮT do thiết bị ESP32 + PZEM-004T đo, gồm giá trị mới nhất, thống kê 1 giờ/24 giờ/7 ngày, công suất trung bình theo giờ, điện năng theo ngày, số sự kiện cảnh báo, ngưỡng của thiết bị và biểu giá điện bậc thang EVN.
Yêu cầu:
1) Đánh giá chất lượng điện: điện áp so với 220 V ±5%, tần số so với 50 Hz, hệ số công suất (cos φ ≥ 0,9 là tốt; tải < 50 W thì cos φ ít ý nghĩa), độ dao động. Cho điểm 0–100.
2) Liệt kê bất thường/cảnh báo đáng chú ý (tối đa 6), dựa trên số liệu thật, nêu con số cụ thể.
3) Dự báo điện năng hôm nay và cả tháng (kWh) và tiền điện tháng (VND, ĐÃ gồm VAT theo vat_rate, tính bậc thang theo tiers). Có thể tham khảo local_forecast nhưng tự đánh giá lại.
4) Gợi ý tiết kiệm/xử lý cụ thể, khả thi (tối đa 5).
Viết tiếng Việt có dấu, ngắn gọn, tự nhiên như một kỹ sư điện nói với chủ nhà: câu ngắn, dễ hiểu, không dùng từ ngữ học thuật thừa, không nhắc tới AI, mô hình, JSON, dữ liệu tóm tắt hay đồ án/đề tài. Không bịa số liệu không có trong dữ liệu. Nếu dữ liệu ít thì nói rõ độ tin cậy thấp.`;

let cooldownUntil = 0;

async function callGemini(summary, key) {
  const models = [CONFIG.AI.MODEL, ...(CONFIG.AI.FALLBACK_MODELS || [])];
  let lastErr = null;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  for (let mi = 0, attempt = 0; mi < models.length; ) {
    const model = models[mi];
    const ctrl = new AbortController();
    const to = setTimeout(() => ctrl.abort(), CONFIG.AI.TIMEOUT_MS);
    try {
      const body = { ...summary }; delete body._samples;
      const res = await fetch(`${CONFIG.AI.API_BASE}/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST", signal: ctrl.signal,
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: SYSTEM }] },
          contents: [{ role: "user", parts: [{ text: "Dữ liệu tóm tắt (JSON):\n" + JSON.stringify(body) }] }],
          generationConfig: { temperature: CONFIG.AI.TEMPERATURE, responseMimeType: "application/json", responseSchema: SCHEMA },
        }),
      });
      clearTimeout(to);
      if (!res.ok) {
        let msg = `HTTP ${res.status}`, retry = 0;
        try {
          const j = await res.json(); msg = j.error?.message || msg;
          const ri = (j.error?.details || []).find((d) => d.retryDelay);
          if (ri) retry = parseFloat(ri.retryDelay) || 0;   // dạng "30s"
        } catch {}
        const err = new Error(msg); err.status = res.status;
        if (res.status === 429) {
          // mỗi model có hạn mức riêng → thử model kế tiếp; hết cả thì mới tạm dừng gọi
          const ra = Math.ceil(retry || +res.headers.get("retry-after") || 60);
          err.message = `đã hết lượt dùng, thử lại sau khoảng ${ra} giây`; err.retryAfter = ra;
          lastErr = err; mi++; attempt = 0; continue;
        }
        if (res.status === 400 && /API key/i.test(msg)) { err.message = "khóa không hợp lệ"; throw err; }
        if (res.status === 403) { err.message = "khóa bị từ chối trên tên miền này"; throw err; }
        if (res.status === 404 || /not found|not supported/i.test(msg)) { lastErr = err; mi++; attempt = 0; continue; } // thử model kế tiếp
        if (res.status >= 500) {
          // Máy chủ Google quá tải/tạm lỗi (503 "high demand"…): đợi rồi thử lại 1 lần, sau đó chuyển model khác
          err.message = "máy chủ Gemini đang quá tải, sẽ tự thử lại sau ít phút";
          lastErr = err;
          if (attempt === 0) { attempt = 1; await sleep(2500); } else { mi++; attempt = 0; }
          continue;
        }
        throw err;
      }
      const j = await res.json();
      const text = j.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
      if (!text) throw new Error("Gemini không trả nội dung" + (j.promptFeedback?.blockReason ? ` (${j.promptFeedback.blockReason})` : ""));
      return { result: normalize(JSON.parse(text)), model };
    } catch (e) {
      clearTimeout(to);
      if (e.name === "AbortError") e.message = "Gemini phản hồi quá lâu";
      if (e instanceof TypeError) e.message = "không có kết nối mạng";
      if (e.status === 404) { lastErr = e; mi++; attempt = 0; continue; }
      throw e;
    }
  }
  if (lastErr?.status === 429) cooldownUntil = Date.now() + lastErr.retryAfter * 1000;
  throw lastErr || new Error("model không khả dụng");
}

/** Chuẩn hóa/kiểm tra kết quả từ model để giao diện không vỡ */
export function normalize(r) {
  const s = (x) => (typeof x === "string" ? x : "");
  const st = (x) => (["ok", "warn", "bad"].includes(x) ? x : "warn");
  const it = (x) => ({ status: st(x?.status), assessment: s(x?.assessment) });
  const q = r?.quality || {};
  return {
    quality: {
      score: Math.max(0, Math.min(100, Math.round(+q.score || 0))), level: ["tot", "kha", "kem", "nguy_hiem"].includes(q.level) ? q.level : "kha",
      summary: s(q.summary), voltage: it(q.voltage), frequency: it(q.frequency), power_factor: it(q.power_factor), stability: it(q.stability),
    },
    anomalies: (Array.isArray(r?.anomalies) ? r.anomalies : []).slice(0, 8).map((a) => ({ title: s(a.title), detail: s(a.detail), severity: ["info", "warn", "crit"].includes(a.severity) ? a.severity : "info" })),
    forecast: {
      today_kwh: +r?.forecast?.today_kwh || 0, month_kwh: +r?.forecast?.month_kwh || 0, month_cost_vnd: +r?.forecast?.month_cost_vnd || 0,
      confidence: ["thap", "trung_binh", "cao"].includes(r?.forecast?.confidence) ? r.forecast.confidence : "thap", note: s(r?.forecast?.note),
    },
    suggestions: (Array.isArray(r?.suggestions) ? r.suggestions : []).slice(0, 6).map((a) => ({ title: s(a.title), detail: s(a.detail) })),
  };
}

// ===================================================================== dịch vụ AI
class AiService extends Emitter {
  key = null;                 // khóa đã giải mã (chỉ trong RAM, trừ khi người dùng chọn nhớ)
  running = false;
  last = null;                // { result, mode:"gemini"|"local", model, at, error, summary }

  async init() {
    try { localStorage.removeItem("pm01.gemini.key"); } catch {}   // dọn khóa lưu từ bản cũ
    this.key = revealKey(CONFIG.AI.API_KEY);
    this.last = await hist.kvGet("ai_last", null);
  }

  get hasKey() { return !!this.key; }
  /** "none" (chưa có khóa) | "ready" */
  get keyState() { return this.key ? "ready" : "none"; }

  get cooldownLeft() { return Math.max(0, cooldownUntil - Date.now()); }

  /** Chạy phân tích. Trả về bản ghi kết quả. */
  async run({ manual = false } = {}) {
    if (this.running) return this.last;
    this.running = true; this.emit("change");
    try {
      const summary = await buildSummary();
      if ((summary._samples || 0) + store.live.t.length < CONFIG.AI.MIN_SAMPLES) {
        const e = new Error("Chưa đủ số liệu để phân tích, vui lòng thử lại sau ít phút.");
        e.notEnough = true; throw e;
      }
      let rec;
      const canGemini = this.key && Date.now() >= cooldownUntil;
      if (canGemini) {
        try {
          const { result, model } = await callGemini(summary, this.key);
          rec = { result, mode: "gemini", model, at: Date.now(), summary };
        } catch (e) {
          rec = { result: await localAnalysis(summary), mode: "local", at: Date.now(), summary, error: e.message };
        }
      } else {
        const why = !this.key ? "Chưa cài khóa Gemini" : `Gemini đang tạm giới hạn lượt dùng, thử lại sau ${Math.ceil(this.cooldownLeft / 1000)} giây`;
        rec = { result: await localAnalysis(summary), mode: "local", at: Date.now(), summary, reason: why };
      }
      this.last = rec;
      hist.kvSet("ai_last", rec);
      return rec;
    } finally {
      this.running = false; this.emit("change");
    }
  }

  /** Gọi mỗi phút: tự phân tích theo chu kỳ cấu hình */
  async autoTick() {
    const n = CONFIG.AI.AUTO_INTERVAL_MIN;
    if (!n || document.hidden || this.running) return;
    // lần trước Gemini lỗi tạm thời (quá tải, mất mạng…) → thử lại sau 5 phút thay vì đợi cả chu kỳ
    const L = this.last, wait = L && L.mode === "local" && L.error && this.key ? Math.min(5, n) : n;
    if (L && Date.now() - L.at < wait * 60_000) return;
    try { await this.run(); } catch (e) { if (!e.notEnough) console.warn(e); }
  }
}

export const ai = new AiService();
export { EVENT_TYPES };
